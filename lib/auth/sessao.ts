/**
 * Sessão de usuário.
 *
 * O cookie carrega um token aleatório de 32 bytes; o banco guarda apenas o
 * sha256 dele (seção 8: nada de segredo em texto puro, nem no banco).
 *
 * Duas validades, as duas obrigatórias:
 *   - absoluta (`expira_em`): a sessão morre nessa hora, use-se ou não;
 *   - por inatividade: sessão sem uso por mais de N minutos é recusada.
 *
 * A organização ativa fica NA SESSÃO, resolvida no login a partir do vínculo.
 * Nenhuma rota aceita organização por parâmetro de URL (seção 2).
 */
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config/ambiente.ts';
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';

export type EscopoSessao = 'FLEX' | 'CLIENTE';

export type Sessao = {
  id: string;
  user_id: string;
  escopo: EscopoSessao;
  organization_id: string | null;
  mfa_exigido: number;
  mfa_verificado_em: string | null;
  ip: string | null;
  user_agent: string | null;
  criado_em: string;
  ultimo_uso_em: string;
  expira_em: string;
  revogada_em: string | null;
  motivo_revogacao: string | null;
};

export type MotivoRecusa =
  | 'token_desconhecido'
  | 'revogada'
  | 'expirada'
  | 'inativa'
  | 'escopo_incorreto'
  | 'usuario_inativo'
  | 'mfa_pendente';

export type LeituraSessao =
  | { ok: true; sessao: Sessao }
  /**
   * `sessao` vem preenchida só quando a recusa é `mfa_pendente`: a sessão
   * existe e é válida, falta o segundo fator. A tela de MFA precisa dela para
   * saber de quem é o fator que está pedindo. Nenhuma outra recusa devolve
   * sessão — recusada é recusada.
   */
  | { ok: false; motivo: MotivoRecusa; sessao?: Sessao };

const TAMANHO_TOKEN = 32;

export function gerarTokenSessao(): string {
  return randomBytes(TAMANHO_TOKEN).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function iso(d: Date): string {
  return d.toISOString();
}

function somarMinutos(d: Date, minutos: number): Date {
  return new Date(d.getTime() + minutos * 60_000);
}

export type EntradaCriarSessao = {
  userId: string;
  escopo: EscopoSessao;
  organizationId?: string | null;
  mfaExigido?: boolean;
  ip?: string | null;
  userAgent?: string | null;
};

export function criarSessao(
  db: Banco,
  entrada: EntradaCriarSessao,
  agora: Date = new Date(),
): { sessao: Sessao; token: string } {
  if (entrada.escopo === 'CLIENTE' && !entrada.organizationId) {
    // Sessão de cliente sem organização não tem como ser filtrada depois.
    throw new Error('Sessão de escopo CLIENTE exige organização ativa.');
  }
  if (entrada.escopo === 'FLEX' && entrada.organizationId) {
    throw new Error('Sessão de escopo FLEX não pertence a nenhuma organização.');
  }

  const token = gerarTokenSessao();
  const id = novoId('ses');
  const criadoEm = iso(agora);
  const expiraEm = iso(somarMinutos(agora, config.sessaoValidadeHoras * 60));

  db.run(
    `INSERT INTO sessions
       (id, token_hash, user_id, escopo, organization_id, mfa_exigido, ip, user_agent,
        criado_em, ultimo_uso_em, expira_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      hashToken(token),
      entrada.userId,
      entrada.escopo,
      entrada.organizationId ?? null,
      entrada.mfaExigido ? 1 : 0,
      entrada.ip ?? null,
      entrada.userAgent ?? null,
      criadoEm,
      criadoEm,
      expiraEm,
    ],
  );

  const sessao = porId(db, id);
  if (!sessao) throw new Error('Falha ao criar a sessão.');
  return { sessao, token };
}

export function porId(db: Banco, id: string): Sessao | null {
  return db.one<Sessao>('SELECT * FROM sessions WHERE id = ?', [id]);
}

/**
 * Lê a sessão do token e devolve o motivo exato da recusa. O motivo serve ao
 * log e à auditoria; a tela mostra sempre mensagem neutra.
 *
 * `escopoEsperado` é a área que está sendo acessada: sessão da Central nunca
 * serve ao Painel, e vice-versa (seção 2).
 */
export function lerSessao(
  db: Banco,
  token: string,
  escopoEsperado: EscopoSessao,
  agora: Date = new Date(),
): LeituraSessao {
  if (!token) return { ok: false, motivo: 'token_desconhecido' };

  const alvo = hashToken(token);
  // A busca é pelo hash do token, não pelo token: comparar igualdade de um
  // valor de 256 bits derivado de aleatório não abre margem a ataque de tempo.
  const sessao = db.one<Sessao>('SELECT * FROM sessions WHERE token_hash = ?', [alvo]);
  if (!sessao) return { ok: false, motivo: 'token_desconhecido' };
  if (sessao.revogada_em) return { ok: false, motivo: 'revogada' };
  if (sessao.escopo !== escopoEsperado) return { ok: false, motivo: 'escopo_incorreto' };

  if (new Date(sessao.expira_em).getTime() <= agora.getTime()) {
    revogarSessao(db, sessao.id, 'expirada', agora);
    return { ok: false, motivo: 'expirada' };
  }

  const limiteInatividade = somarMinutos(
    new Date(sessao.ultimo_uso_em),
    config.sessaoInatividadeMinutos,
  );
  if (limiteInatividade.getTime() <= agora.getTime()) {
    revogarSessao(db, sessao.id, 'inatividade', agora);
    return { ok: false, motivo: 'inativa' };
  }

  // O dono da sessão ainda vale? `ativo = 0` e `bloqueado_em` barravam só o
  // login novo, então um desligamento ou um bloqueio por suspeita demoravam
  // até a validade absoluta da sessão (12 h no padrão) para fazer efeito — com
  // a janela de inatividade sendo renovada a cada clique. A conferência é uma
  // leitura por requisição, e é ela que faz "bloquear o usuário" significar
  // alguma coisa agora.
  const dono = db.one<{ ativo: number; bloqueado_em: string | null; excluido_em: string | null }>(
    'SELECT ativo, bloqueado_em, excluido_em FROM users WHERE id = ?',
    [sessao.user_id],
  );
  if (!dono || dono.ativo !== 1 || dono.bloqueado_em !== null || dono.excluido_em !== null) {
    revogarSessao(db, sessao.id, 'usuario_inativo', agora);
    return { ok: false, motivo: 'usuario_inativo' };
  }

  if (sessao.mfa_exigido === 1 && !sessao.mfa_verificado_em) {
    return { ok: false, motivo: 'mfa_pendente', sessao };
  }

  return { ok: true, sessao };
}

/** Marca uso agora, empurrando a janela de inatividade (não a validade absoluta). */
export function renovarSessao(db: Banco, id: string, agora: Date = new Date()): void {
  db.run('UPDATE sessions SET ultimo_uso_em = ? WHERE id = ? AND revogada_em IS NULL', [
    iso(agora),
    id,
  ]);
}

export function marcarMfaVerificado(db: Banco, id: string, agora: Date = new Date()): void {
  db.run('UPDATE sessions SET mfa_verificado_em = ?, ultimo_uso_em = ? WHERE id = ?', [
    iso(agora),
    iso(agora),
    id,
  ]);
}

export function revogarSessao(
  db: Banco,
  id: string,
  motivo: string,
  agora: Date = new Date(),
): void {
  db.run(
    `UPDATE sessions SET revogada_em = ?, motivo_revogacao = ?
      WHERE id = ? AND revogada_em IS NULL`,
    [iso(agora), motivo, id],
  );
}

/**
 * Revoga todas as sessões do usuário. Usado em troca de senha, redefinição,
 * bloqueio e no botão "encerrar sessões" da Central (seção 5.3).
 */
export function revogarSessoesDoUsuario(
  db: Banco,
  userId: string,
  motivo: string,
  agora: Date = new Date(),
  exceto?: string,
): number {
  const r = db.run(
    `UPDATE sessions SET revogada_em = ?, motivo_revogacao = ?
      WHERE user_id = ? AND revogada_em IS NULL AND (? IS NULL OR id <> ?)`,
    [iso(agora), motivo, userId, exceto ?? null, exceto ?? ''],
  );
  return r.alteradas;
}

export function sessoesAtivasDoUsuario(db: Banco, userId: string): Sessao[] {
  return db.query<Sessao>(
    `SELECT * FROM sessions
      WHERE user_id = ? AND revogada_em IS NULL
      ORDER BY ultimo_uso_em DESC`,
    [userId],
  );
}
