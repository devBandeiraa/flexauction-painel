/**
 * Recuperação de senha.
 *
 * Regras que o fluxo garante:
 *
 *  * **resposta neutra.** Pedir redefinição para e-mail que existe e para
 *    e-mail que não existe devolve exatamente a mesma coisa. O formulário de
 *    "esqueci a senha" não é consulta de base de usuários;
 *  * **token de uso único, com expiração.** O banco guarda só o sha256 do
 *    token; usar duas vezes falha, e pedir um novo invalida os anteriores;
 *  * **a redefinição derruba as sessões.** Quem redefine senha pode estar
 *    reagindo a um acesso indevido; deixar a sessão do invasor viva anularia o
 *    propósito;
 *  * **limite por hora.** Sem limite, o formulário vira ferramenta de spam
 *    contra o dono do endereço.
 *
 * O token nunca é registrado em log nem em auditoria — só o fato do pedido.
 */
import { randomBytes } from 'node:crypto';
import type { Banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import { novoId } from '../dominio/id.ts';
import { log } from '../log.ts';
import { ACAO, registrarAutenticacao } from '../auditoria.ts';
import { enviarEmail } from '../integracoes/email/index.ts';
import { gerarHashSenha, validarForcaSenha, verificarSenha } from './password.ts';
import { hashToken, revogarSessoesDoUsuario, type EscopoSessao } from './sessao.ts';

export type Area = 'PAINEL' | 'CENTRAL';

export function areaDoEscopo(escopo: EscopoSessao): Area {
  return escopo === 'FLEX' ? 'PAINEL' : 'CENTRAL';
}

function caminhoDaArea(escopo: EscopoSessao): string {
  return escopo === 'FLEX' ? '/admin' : '/central';
}

export type TokenReset = {
  id: string;
  token_hash: string;
  user_id: string;
  ip_solicitante: string | null;
  criado_em: string;
  expira_em: string;
  usado_em: string | null;
  invalidado_em: string | null;
};

export function gerarTokenReset(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Resposta de `solicitarRedefinicao`. É sempre a mesma: a tela mostra "se o
 * endereço existir, você vai receber um e-mail". `enviado` e `motivo` existem
 * para teste e log — não para a resposta HTTP.
 */
export type ResultadoSolicitacao = {
  readonly aceito: true;
  readonly enviado: boolean;
  readonly motivo: 'enviado' | 'email_desconhecido' | 'usuario_inativo' | 'limite_por_hora';
};

export type EntradaSolicitacao = {
  email: string;
  escopo: EscopoSessao;
  ip?: string | null;
  userAgent?: string | null;
};

export async function solicitarRedefinicao(
  db: Banco,
  entrada: EntradaSolicitacao,
  agora: Date = new Date(),
): Promise<ResultadoSolicitacao> {
  const email = entrada.email.trim().toLowerCase();
  const area = areaDoEscopo(entrada.escopo);

  const usuario = db.one<{ id: string; nome: string; email: string; ativo: number; bloqueado_em: string | null }>(
    `SELECT id, nome, email, ativo, bloqueado_em
       FROM users
      WHERE lower(email) = ? AND escopo = ? AND excluido_em IS NULL`,
    [email, entrada.escopo],
  );

  const comum = {
    area,
    email,
    ip: entrada.ip ?? null,
    userAgent: entrada.userAgent ?? null,
  };

  if (!usuario) {
    // Registra a tentativa — varredura de endereços precisa ficar visível —
    // mas não envia nada e responde igual ao caso de sucesso.
    registrarAutenticacao(
      db,
      { ...comum, acao: ACAO.senhaResetSolicitado, detalhe: { resultado: 'email_desconhecido' } },
      agora,
    );
    return { aceito: true, enviado: false, motivo: 'email_desconhecido' };
  }

  if (usuario.ativo !== 1 || usuario.bloqueado_em !== null) {
    registrarAutenticacao(
      db,
      {
        ...comum,
        acao: ACAO.senhaResetSolicitado,
        userId: usuario.id,
        nome: usuario.nome,
        detalhe: { resultado: 'usuario_inativo' },
      },
      agora,
    );
    return { aceito: true, enviado: false, motivo: 'usuario_inativo' };
  }

  const umaHoraAtras = new Date(agora.getTime() - 60 * 60_000).toISOString();
  // A contagem **não** decide aqui: ela é relida dentro da transação, abaixo
  // (D-212, D-264). Esta leitura só evita gerar token e abrir transação quando
  // o limite já estourou — o veredito é o da transação.
  const recentes = db.one<{ total: number }>(
    'SELECT COUNT(*) AS total FROM password_reset_tokens WHERE user_id = ? AND criado_em >= ?',
    [usuario.id, umaHoraAtras],
  );
  if ((recentes?.total ?? 0) >= config.resetSenhaMaxPorHora) {
    registrarAutenticacao(
      db,
      {
        ...comum,
        acao: ACAO.senhaResetSolicitado,
        userId: usuario.id,
        nome: usuario.nome,
        detalhe: { resultado: 'limite_por_hora', limite: config.resetSenhaMaxPorHora },
      },
      agora,
    );
    return { aceito: true, enviado: false, motivo: 'limite_por_hora' };
  }

  const token = gerarTokenReset();
  const id = novoId('prt');
  const expiraEm = new Date(agora.getTime() + config.resetSenhaValidadeMinutos * 60_000);

  // Seção 8: invalidação dos tokens anteriores, token novo e a trilha que os
  // descreve entram juntos — token válido sem evento não teria quem o pediu.
  const dentroDoLimite = db.transacao(() => {
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): a contagem da janela de uma
    // hora decide se o token é criado. Lida fora, dois pedidos simultâneos no
    // último lugar da janela criavam os dois tokens e o limite por hora era
    // ultrapassado — o limite existe contra enxurrada de e-mail e de tentativa.
    const agoraRecentes = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM password_reset_tokens WHERE user_id = ? AND criado_em >= ?',
      [usuario.id, umaHoraAtras],
    );
    if ((agoraRecentes?.total ?? 0) >= config.resetSenhaMaxPorHora) return false;

    // Pedir um token novo invalida os anteriores: um link válido por vez.
    db.run(
      `UPDATE password_reset_tokens SET invalidado_em = ?
        WHERE user_id = ? AND usado_em IS NULL AND invalidado_em IS NULL`,
      [agora.toISOString(), usuario.id],
    );

    db.run(
      `INSERT INTO password_reset_tokens
         (id, token_hash, user_id, ip_solicitante, criado_em, expira_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, hashToken(token), usuario.id, entrada.ip ?? null, agora.toISOString(), expiraEm.toISOString()],
    );

    // A auditoria vem **antes** do envio. O token já existe no banco neste
    // ponto; se o processo morrer durante o `await` do provedor de e-mail — numa
    // plataforma que recicla a função depois de responder, por exemplo —, ficaria
    // um token válido sem nenhum registro de quem o pediu. O evento não depende
    // do resultado do envio; a falha de envio, quando houver, vira evento próprio.
    registrarAutenticacao(
      db,
      {
        ...comum,
        acao: ACAO.senhaResetSolicitado,
        userId: usuario.id,
        nome: usuario.nome,
        detalhe: { resultado: 'enviado', tokenId: id, expiraEm: expiraEm.toISOString() },
      },
      agora,
    );
    return true;
  });

  if (!dentroDoLimite) {
    registrarAutenticacao(
      db,
      {
        ...comum,
        acao: ACAO.senhaResetSolicitado,
        userId: usuario.id,
        nome: usuario.nome,
        detalhe: { resultado: 'limite_por_hora', limite: config.resetSenhaMaxPorHora },
      },
      agora,
    );
    return { aceito: true, enviado: false, motivo: 'limite_por_hora' };
  }

  const url = `${config.appUrl}${caminhoDaArea(entrada.escopo)}/redefinir-senha?token=${encodeURIComponent(token)}`;
  await enviarEmail({
    para: { email: usuario.email, nome: usuario.nome },
    assunto: 'Redefinição de senha — FlexAuction',
    etiqueta: 'senha.reset',
    // Uma solicitação, um e-mail: a chave inclui o id do token.
    chaveIdempotencia: `senha.reset:${id}`,
    texto: [
      `Olá, ${usuario.nome}.`,
      '',
      'Recebemos um pedido para redefinir a senha de acesso à plataforma da FlexAuction.',
      `Para escolher uma senha nova, acesse: ${url}`,
      '',
      `O link vale por ${config.resetSenhaValidadeMinutos} minutos e só pode ser usado uma vez.`,
      'Se não foi você que pediu, ignore esta mensagem: sua senha atual continua valendo.',
    ].join('\n'),
  });

  // O token sai daqui só dentro do e-mail. Nem a resposta nem o log o veem;
  // em desenvolvimento, a caixa de saída do adaptador dev mostra o link.
  return { aceito: true, enviado: true, motivo: 'enviado' };
}

export type MotivoTokenInvalido = 'desconhecido' | 'expirado' | 'usado' | 'invalidado' | 'usuario_inativo';

export type LeituraToken =
  | { ok: true; registro: TokenReset; userId: string; escopo: EscopoSessao; email: string; nome: string }
  | { ok: false; motivo: MotivoTokenInvalido };

/**
 * Valida o token sem consumir. A tela de "escolher senha nova" chama isto para
 * decidir se mostra o formulário ou a mensagem de link expirado.
 */
export function validarTokenReset(db: Banco, token: string, agora: Date = new Date()): LeituraToken {
  if (!token) return { ok: false, motivo: 'desconhecido' };

  const registro = db.one<TokenReset>('SELECT * FROM password_reset_tokens WHERE token_hash = ?', [
    hashToken(token),
  ]);
  if (!registro) return { ok: false, motivo: 'desconhecido' };
  if (registro.usado_em) return { ok: false, motivo: 'usado' };
  if (registro.invalidado_em) return { ok: false, motivo: 'invalidado' };
  if (new Date(registro.expira_em).getTime() <= agora.getTime()) {
    return { ok: false, motivo: 'expirado' };
  }

  const usuario = db.one<{
    id: string;
    escopo: EscopoSessao;
    email: string;
    nome: string;
    ativo: number;
    bloqueado_em: string | null;
  }>('SELECT id, escopo, email, nome, ativo, bloqueado_em FROM users WHERE id = ? AND excluido_em IS NULL', [
    registro.user_id,
  ]);
  if (!usuario || usuario.ativo !== 1 || usuario.bloqueado_em !== null) {
    return { ok: false, motivo: 'usuario_inativo' };
  }

  return {
    ok: true,
    registro,
    userId: usuario.id,
    escopo: usuario.escopo,
    email: usuario.email,
    nome: usuario.nome,
  };
}

export type ResultadoRedefinicao =
  | { ok: true; userId: string; sessoesRevogadas: number }
  | { ok: false; motivo: MotivoTokenInvalido | 'senha_fraca' | 'senha_repetida'; problemas?: string[] };

export type EntradaRedefinicao = {
  token: string;
  novaSenha: string;
  ip?: string | null;
  userAgent?: string | null;
};

/**
 * Consome o token e troca a senha. Em caso de sucesso, invalida os outros
 * tokens do usuário e revoga todas as sessões dele.
 */
export async function redefinirSenha(
  db: Banco,
  entrada: EntradaRedefinicao,
  agora: Date = new Date(),
): Promise<ResultadoRedefinicao> {
  const leitura = validarTokenReset(db, entrada.token, agora);
  if (!leitura.ok) {
    log.warn('senha.reset.token_invalido', { motivo: leitura.motivo });
    return { ok: false, motivo: leitura.motivo };
  }

  const problemas = validarForcaSenha(entrada.novaSenha);
  if (problemas.length > 0) return { ok: false, motivo: 'senha_fraca', problemas };

  const atual = db.one<{ senha_hash: string }>('SELECT senha_hash FROM users WHERE id = ?', [
    leitura.userId,
  ]);
  if (atual && verificarSenha(entrada.novaSenha, atual.senha_hash).ok) {
    // Repetir a senha anterior esvazia o sentido de redefinir depois de um
    // incidente, e o token já foi gasto — então o pedido é recusado antes.
    return { ok: false, motivo: 'senha_repetida' };
  }

  const area = areaDoEscopo(leitura.escopo);
  let sessoesRevogadas = 0;
  // O hash fica **fora** da transação, pelo motivo documentado em
  // `lib/auth/login.ts`: `scrypt` com N=2¹⁶ é caro e puro, e calculá-lo dentro
  // seguraria o único lock de escrita do SQLite pelo tempo todo do hash.
  const hashNovo = gerarHashSenha(entrada.novaSenha);

  const trocada = db.transacao<true | MotivoTokenInvalido>(() => {
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): `validarTokenReset` leu
    // `usado_em IS NULL` fora, e é esse estado que decide a troca de senha.
    // Dois pedidos simultâneos com o mesmo link gastavam o token duas vezes:
    // duas senhas gravadas (a última vencia, sem o usuário saber qual) e dois
    // eventos `senhaResetConcluido` para um token de uso único. O consumo vem
    // **primeiro** e condicionado: quem não consome não troca senha nenhuma.
    // O estado da conta também decide esta escrita: `validarTokenReset` leu
    // `ativo` e `bloqueado_em` fora e recusa `usuario_inativo`, e sem a
    // releitura a equipe que bloqueia uma conta comprometida na janela entre a
    // leitura e o `BEGIN` ainda teria a senha trocada e as sessões legítimas
    // revogadas por quem tem o link. Vem antes do consumo: conta recusada não
    // gasta o token.
    const conta = db.one<{ ativo: number; bloqueado_em: string | null }>(
      'SELECT ativo, bloqueado_em FROM users WHERE id = ? AND excluido_em IS NULL',
      [leitura.userId],
    );
    if (!conta || conta.ativo !== 1 || conta.bloqueado_em !== null) return 'usuario_inativo';

    const consumido = db.run(
      `UPDATE password_reset_tokens SET usado_em = ?
        WHERE id = ? AND usado_em IS NULL AND invalidado_em IS NULL`,
      [agora.toISOString(), leitura.registro.id],
    ).alteradas;
    if (consumido !== 1) return 'usado';

    db.run('UPDATE users SET senha_hash = ?, atualizado_em = ? WHERE id = ?', [
      hashNovo,
      agora.toISOString(),
      leitura.userId,
    ]);
    db.run(
      `UPDATE password_reset_tokens SET invalidado_em = ?
        WHERE user_id = ? AND usado_em IS NULL AND invalidado_em IS NULL`,
      [agora.toISOString(), leitura.userId],
    );
    sessoesRevogadas = revogarSessoesDoUsuario(db, leitura.userId, 'troca_de_senha', agora);

    registrarAutenticacao(
      db,
      {
        acao: ACAO.senhaResetConcluido,
        area,
        userId: leitura.userId,
        email: leitura.email,
        nome: leitura.nome,
        ip: entrada.ip ?? null,
        userAgent: entrada.userAgent ?? null,
        detalhe: { tokenId: leitura.registro.id, sessoesRevogadas },
      },
      agora,
    );
    // Evento próprio para o campo: a trilha diz que a senha mudou, sem o valor.
    registrarAutenticacao(
      db,
      {
        acao: ACAO.senhaAlterada,
        area,
        userId: leitura.userId,
        email: leitura.email,
        nome: leitura.nome,
        ip: entrada.ip ?? null,
        userAgent: entrada.userAgent ?? null,
        detalhe: { origem: 'recuperacao_de_senha' },
      },
      agora,
    );
    return true;
  });

  // Perdeu a corrida (token gasto por outro pedido, ou conta que a equipe
  // acabou de desativar): nada foi escrito nesta chamada.
  if (trocada !== true) {
    log.warn('senha.reset.token_invalido', { motivo: trocada });
    return { ok: false, motivo: trocada };
  }

  await enviarEmail({
    para: { email: leitura.email, nome: leitura.nome },
    assunto: 'Sua senha foi alterada — FlexAuction',
    etiqueta: 'senha.alterada',
    chaveIdempotencia: `senha.alterada:${leitura.registro.id}`,
    texto: [
      `Olá, ${leitura.nome}.`,
      '',
      'A senha de acesso à plataforma da FlexAuction acabou de ser alterada, e as sessões',
      'abertas foram encerradas.',
      '',
      'Se não foi você, procure a equipe da FlexAuction imediatamente.',
    ].join('\n'),
  });

  return { ok: true, userId: leitura.userId, sessoesRevogadas };
}
