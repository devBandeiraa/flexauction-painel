/**
 * Segundo fator (MFA) por aplicativo autenticador.
 *
 * Seção 6.6 e seção 8: obrigatório para os papéis administrativos da Flex,
 * oferecido aos administradores do cliente. Quem decide a obrigatoriedade é o
 * catálogo de papéis (`papelExigeMfa`), não esta camada.
 *
 * Decisões:
 *
 *  * o segredo TOTP é credencial, então fica **cifrado** no banco (AES-256-GCM
 *    com chave derivada de `APP_SECRET`). Vazamento de banco sem vazamento do
 *    segredo da aplicação não gera código válido;
 *  * a inscrição só vale depois de o usuário provar que configurou o aplicativo
 *    — enquanto não confirma, o MFA não bloqueia nem protege nada;
 *  * código já usado não serve de novo, mesmo dentro dos 30 segundos de
 *    validade: o último passo aceito fica gravado;
 *  * os códigos de recuperação são guardados em hash, como senha de uso único,
 *    e mostrados ao usuário uma única vez.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import type { Banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import { novoId } from '../dominio/id.ts';
import { log } from '../log.ts';
import { ACAO, registrarAutenticacao } from '../auditoria.ts';
import { papelExigeMfa } from './permissoes.ts';
import { areaDoEscopo } from './recuperacao-senha.ts';
import type { EscopoSessao } from './sessao.ts';
import {
  ALGORITMO_TOTP,
  comparacaoConstante,
  conferirCodigo,
  gerarSegredoTotp,
  uriOtpauth,
} from './totp.ts';

export const QUANTIDADE_CODIGOS_RECUPERACAO = 10;

/**
 * De onde veio o pedido, para a trilha (seção 8).
 *
 * Opcional e no fim da assinatura de propósito: o fluxo de login grava o que
 * sabe e as chamadas antigas continuam valendo. Quando a borda sabe o IP, a
 * sessão e a empresa — é o caso da tela da Central (tarefa 4.14) —, a linha da
 * trilha passa a ter origem completa em vez de só a área.
 */
export type OrigemMfa = {
  ip?: string | null;
  userAgent?: string | null;
  sessaoId?: string | null;
  organizationId?: string | null;
};
const EMISSOR = 'FlexAuction';
const VERSAO_CIFRA = 'v1';

function chaveDeCifra(): Buffer {
  // HKDF separa a chave de cifra do segredo bruto da aplicação: o mesmo
  // APP_SECRET serve a propósitos distintos sem reaproveitar material.
  return Buffer.from(hkdfSync('sha256', config.appSecret, 'flex-mfa-v1', 'aes-256-gcm', 32));
}

export function cifrarSegredo(segredo: string): string {
  const iv = randomBytes(12);
  const cifra = createCipheriv('aes-256-gcm', chaveDeCifra(), iv);
  const dados = Buffer.concat([cifra.update(segredo, 'utf8'), cifra.final()]);
  return [
    VERSAO_CIFRA,
    iv.toString('base64url'),
    cifra.getAuthTag().toString('base64url'),
    dados.toString('base64url'),
  ].join('$');
}

export function decifrarSegredo(armazenado: string): string {
  const partes = armazenado.split('$');
  if (partes.length !== 4 || partes[0] !== VERSAO_CIFRA) {
    throw new Error('Segredo de MFA em formato desconhecido.');
  }
  const decifra = createDecipheriv(
    'aes-256-gcm',
    chaveDeCifra(),
    Buffer.from(partes[1]!, 'base64url'),
  );
  decifra.setAuthTag(Buffer.from(partes[2]!, 'base64url'));
  return Buffer.concat([
    decifra.update(Buffer.from(partes[3]!, 'base64url')),
    decifra.final(),
  ]).toString('utf8');
}

function hashCodigo(codigo: string): string {
  // Código de recuperação é aleatório e de alta entropia, como token de sessão:
  // sha256 basta e mantém a verificação rápida.
  return createHash('sha256').update(normalizarCodigo(codigo)).digest('hex');
}

function normalizarCodigo(codigo: string): string {
  return codigo.toUpperCase().replaceAll(/[\s-]/g, '');
}

function gerarCodigoRecuperacao(): string {
  const bruto = randomBytes(5).toString('hex').toUpperCase();
  return `${bruto.slice(0, 5)}-${bruto.slice(5)}`;
}

export type EstadoMfa = {
  inscrito: boolean;
  confirmado: boolean;
  /** `true` quando o papel do usuário torna o MFA obrigatório. */
  obrigatorio: boolean;
  codigosRecuperacaoRestantes: number;
};

type LinhaUsuario = {
  id: string;
  escopo: EscopoSessao;
  email: string;
  nome: string;
};

function usuario(db: Banco, userId: string): LinhaUsuario {
  const u = db.one<LinhaUsuario>(
    'SELECT id, escopo, email, nome FROM users WHERE id = ? AND excluido_em IS NULL',
    [userId],
  );
  if (!u) throw new Error(`Usuário inexistente: ${userId}`);
  return u;
}

/** Papéis ativos do usuário exigem MFA? Sem vínculo, não exige. */
export function mfaObrigatorioPara(db: Banco, userId: string): boolean {
  const papeis = db.query<{ chave: string }>(
    `SELECT r.chave FROM memberships m
       JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.revogado_em IS NULL`,
    [userId],
  );
  return papeis.some((p) => papelExigeMfa(p.chave));
}

/** Existe segundo fator **confirmado** para este usuário? */
export function temMfaConfirmado(db: Banco, userId: string): boolean {
  const registro = db.one<{ confirmado_em: string | null }>(
    'SELECT confirmado_em FROM mfa_secrets WHERE user_id = ?',
    [userId],
  );
  return Boolean(registro?.confirmado_em);
}

/**
 * A sessão deste login nasce com segundo fator pendente?
 *
 * Duas razões independentes, e é por isso que esta função existe separada de
 * `mfaObrigatorioPara` (tarefa 4.14): o papel exige o fator, **ou** a pessoa
 * escolheu ativá-lo. Sem o segundo caso, o MFA opcional do administrador do
 * cliente não protegeria nada — a conta guardaria um segredo confirmado e o
 * login continuaria pedindo só a senha, que é o contrário do que a pessoa
 * pediu ao ativar.
 *
 * Quem desativa volta a entrar só com a senha, e isso é escolha dela: o
 * registro deixa de existir e a trilha guarda quem desativou e quando.
 */
export function mfaExigidoNoLogin(db: Banco, userId: string): boolean {
  return mfaObrigatorioPara(db, userId) || temMfaConfirmado(db, userId);
}

export function estadoMfa(db: Banco, userId: string): EstadoMfa {
  const registro = db.one<{ confirmado_em: string | null }>(
    'SELECT confirmado_em FROM mfa_secrets WHERE user_id = ?',
    [userId],
  );
  const restantes = db.one<{ total: number }>(
    'SELECT COUNT(*) AS total FROM mfa_recovery_codes WHERE user_id = ? AND usado_em IS NULL',
    [userId],
  );
  return {
    inscrito: registro !== null,
    confirmado: Boolean(registro?.confirmado_em),
    obrigatorio: mfaObrigatorioPara(db, userId),
    codigosRecuperacaoRestantes: restantes?.total ?? 0,
  };
}

export type Inscricao = {
  /** Mostrado uma vez, para digitar no aplicativo caso o QR não sirva. */
  segredoBase32: string;
  uri: string;
};

/**
 * Começa a inscrição: gera segredo novo, guarda cifrado e devolve o que a tela
 * mostra. Chamar de novo antes de confirmar substitui o segredo pendente —
 * quem recomeça o processo não deve ficar preso a um QR que já fechou.
 * Já confirmado não é substituído em silêncio: é preciso desativar primeiro.
 */
export function iniciarInscricaoMfa(db: Banco, userId: string, agora = new Date()): Inscricao {
  const u = usuario(db, userId);
  const atual = db.one<{ id: string; confirmado_em: string | null }>(
    'SELECT id, confirmado_em FROM mfa_secrets WHERE user_id = ?',
    [userId],
  );
  if (atual?.confirmado_em) {
    throw new Error('MFA já está ativo para este usuário. Desative antes de inscrever de novo.');
  }

  const segredo = gerarSegredoTotp();
  const cifrado = cifrarSegredo(segredo);
  const quando = agora.toISOString();

  if (atual) {
    db.run(
      `UPDATE mfa_secrets
          SET segredo_cifrado = ?, algoritmo = ?, atualizado_em = ?, ultimo_passo = NULL
        WHERE id = ?`,
      [cifrado, ALGORITMO_TOTP, quando, atual.id],
    );
  } else {
    db.run(
      `INSERT INTO mfa_secrets (id, user_id, segredo_cifrado, algoritmo, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [novoId('mfa'), userId, cifrado, ALGORITMO_TOTP, quando, quando],
    );
  }

  return {
    segredoBase32: segredo,
    uri: uriOtpauth({ segredoBase32: segredo, conta: u.email, emissor: EMISSOR }),
  };
}

/**
 * Inscrição já começada e ainda não confirmada, ou `null`.
 *
 * Existe para a tela poder **reexibir** o mesmo segredo em vez de chamar
 * `iniciarInscricaoMfa` de novo: gerar segredo novo a cada visita invalidaria o
 * que a pessoa acabou de cadastrar no aplicativo.
 */
export function inscricaoPendente(db: Banco, userId: string): Inscricao | null {
  const u = usuario(db, userId);
  const registro = db.one<{ segredo_cifrado: string; confirmado_em: string | null }>(
    'SELECT segredo_cifrado, confirmado_em FROM mfa_secrets WHERE user_id = ?',
    [userId],
  );
  if (!registro || registro.confirmado_em) return null;
  const segredo = decifrarSegredo(registro.segredo_cifrado);
  return {
    segredoBase32: segredo,
    uri: uriOtpauth({ segredoBase32: segredo, conta: u.email, emissor: EMISSOR }),
  };
}

export type ResultadoConfirmacao =
  | { ok: true; codigosRecuperacao: string[] }
  | { ok: false; motivo: 'sem_inscricao' | 'ja_confirmado' | 'codigo_invalido' };

/**
 * Confirma a inscrição com um código do aplicativo e devolve os códigos de
 * recuperação — a única vez em que eles aparecem em texto.
 */
export function confirmarInscricaoMfa(
  db: Banco,
  userId: string,
  codigo: string,
  agora = new Date(),
  origem: OrigemMfa = {},
): ResultadoConfirmacao {
  const u = usuario(db, userId);
  const registro = db.one<{ id: string; segredo_cifrado: string; confirmado_em: string | null }>(
    'SELECT id, segredo_cifrado, confirmado_em FROM mfa_secrets WHERE user_id = ?',
    [userId],
  );
  if (!registro) return { ok: false, motivo: 'sem_inscricao' };
  if (registro.confirmado_em) return { ok: false, motivo: 'ja_confirmado' };

  const conferencia = conferirCodigo(decifrarSegredo(registro.segredo_cifrado), codigo, agora);
  if (!conferencia.ok) {
    registrarAutenticacao(
      db,
      {
        acao: ACAO.mfaFalha,
        area: areaDoEscopo(u.escopo),
        userId,
        email: u.email,
        nome: u.nome,
        detalhe: { etapa: 'inscricao' },
      },
      agora,
    );
    return { ok: false, motivo: 'codigo_invalido' };
  }

  const codigos = Array.from({ length: QUANTIDADE_CODIGOS_RECUPERACAO }, gerarCodigoRecuperacao);
  const quando = agora.toISOString();

  // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): `confirmado_em` foi lido lá
  // em cima para recusar `ja_confirmado`, e é ele que decide esta escrita. Duas
  // confirmações simultâneas passavam as duas pela conferência, e a segunda
  // apagava os códigos de recuperação que o usuário já tinha visto na primeira.
  // O `WHERE confirmado_em IS NULL` é a trava: quem perde a corrida não escreve.
  const confirmou = db.transacao(() => {
    const alteradas = db.run(
      `UPDATE mfa_secrets SET confirmado_em = ?, atualizado_em = ?, ultimo_passo = ?
        WHERE id = ? AND confirmado_em IS NULL`,
      [quando, quando, conferencia.passo, registro.id],
    ).alteradas;
    if (alteradas !== 1) return false;
    db.run('DELETE FROM mfa_recovery_codes WHERE user_id = ?', [userId]);
    for (const c of codigos) {
      db.run(
        'INSERT INTO mfa_recovery_codes (id, user_id, codigo_hash, criado_em) VALUES (?, ?, ?, ?)',
        [novoId('rec'), userId, hashCodigo(c), quando],
      );
    }
    registrarAutenticacao(
      db,
      {
        acao: ACAO.mfaInscrito,
        area: areaDoEscopo(u.escopo),
        userId,
        email: u.email,
        nome: u.nome,
        ...origem,
        detalhe: { algoritmo: ALGORITMO_TOTP, codigosRecuperacao: codigos.length },
      },
      agora,
    );
    return true;
  });
  if (!confirmou) return { ok: false, motivo: 'ja_confirmado' };

  return { ok: true, codigosRecuperacao: codigos };
}

export type MotivoFalhaMfa =
  | 'sem_inscricao'
  | 'nao_confirmado'
  | 'codigo_invalido'
  | 'codigo_reutilizado';

export type ResultadoVerificacaoMfa =
  | { ok: true; via: 'totp' | 'recuperacao'; codigosRecuperacaoRestantes: number }
  | { ok: false; motivo: MotivoFalhaMfa };

/**
 * Verifica o segundo fator no login. Aceita código do aplicativo ou código de
 * recuperação; o de recuperação é consumido.
 */
export function verificarMfa(
  db: Banco,
  userId: string,
  codigo: string,
  agora = new Date(),
  origem: OrigemMfa = {},
): ResultadoVerificacaoMfa {
  const u = usuario(db, userId);
  const area = areaDoEscopo(u.escopo);
  const registrarFalha = (motivo: MotivoFalhaMfa) => {
    registrarAutenticacao(
      db,
      {
        acao: ACAO.mfaFalha,
        area,
        userId,
        email: u.email,
        nome: u.nome,
        ...origem,
        detalhe: { motivo },
      },
      agora,
    );
    log.warn('mfa.falha', { userId, motivo });
    return { ok: false as const, motivo };
  };

  const registro = db.one<{
    id: string;
    segredo_cifrado: string;
    confirmado_em: string | null;
    ultimo_passo: number | null;
  }>('SELECT id, segredo_cifrado, confirmado_em, ultimo_passo FROM mfa_secrets WHERE user_id = ?', [
    userId,
  ]);
  if (!registro) return registrarFalha('sem_inscricao');
  if (!registro.confirmado_em) return registrarFalha('nao_confirmado');

  const conferencia = conferirCodigo(decifrarSegredo(registro.segredo_cifrado), codigo, agora);
  if (conferencia.ok) {
    // Código já usado não vale de novo, nem dentro da janela de 30 segundos.
    if (registro.ultimo_passo !== null && conferencia.passo <= registro.ultimo_passo) {
      return registrarFalha('codigo_reutilizado');
    }
    // Seção 8: o passo consumido e a trilha da verificação são atômicos — passo
    // gravado sem evento deixaria a verificação sem autor e data.
    //
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): `ultimo_passo` foi lido
    // fora para recusar `codigo_reutilizado`, e é ele que decide esta escrita.
    // Duas verificações simultâneas com o **mesmo** código liam `ultimo_passo`
    // antigo, passavam as duas pela conferência de reuso e gravavam as duas — o
    // mesmo código de seis dígitos valia duas vezes, que é exatamente o replay
    // que o segundo fator existe para impedir. A condição no `WHERE` é a trava.
    const consumido = db.transacao(() => {
      const alteradas = db.run(
        `UPDATE mfa_secrets SET ultimo_passo = ?, atualizado_em = ?
          WHERE id = ? AND (ultimo_passo IS NULL OR ultimo_passo < ?)`,
        [conferencia.passo, agora.toISOString(), registro.id, conferencia.passo],
      ).alteradas;
      if (alteradas !== 1) return false;
      registrarAutenticacao(
        db,
        {
          acao: ACAO.mfaVerificado,
          area,
          userId,
          email: u.email,
          nome: u.nome,
          ...origem,
          detalhe: { via: 'totp' },
        },
        agora,
      );
      return true;
    });
    if (!consumido) return registrarFalha('codigo_reutilizado');
    return {
      ok: true,
      via: 'totp',
      codigosRecuperacaoRestantes: estadoMfa(db, userId).codigosRecuperacaoRestantes,
    };
  }

  // Código de recuperação. A comparação é por hash, e o código é consumido.
  const alvo = hashCodigo(codigo);
  const disponiveis = db.query<{ id: string; codigo_hash: string }>(
    'SELECT id, codigo_hash FROM mfa_recovery_codes WHERE user_id = ? AND usado_em IS NULL',
    [userId],
  );
  const achado = disponiveis.find((c) => comparacaoConstante(c.codigo_hash, alvo));
  if (!achado) return registrarFalha('codigo_invalido');

  // Seção 8: o consumo do código e a trilha que o descreve são atômicos — código
  // gasto sem evento deixaria o uso do fator de recuperação sem rastro.
  //
  // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): `usado_em IS NULL` foi lido
  // fora, e é ele que decide o consumo. Dois pedidos simultâneos com o mesmo
  // código de recuperação achavam os dois a linha livre e entravam os dois — um
  // código de uso único gasto duas vezes. O `WHERE usado_em IS NULL` é a trava.
  const restantes = db.transacao(() => {
    const alteradas = db.run(
      'UPDATE mfa_recovery_codes SET usado_em = ? WHERE id = ? AND usado_em IS NULL',
      [agora.toISOString(), achado.id],
    ).alteradas;
    if (alteradas !== 1) return null;
    const sobrando = estadoMfa(db, userId).codigosRecuperacaoRestantes;
    registrarAutenticacao(
      db,
      {
        acao: ACAO.mfaVerificado,
        area,
        userId,
        email: u.email,
        nome: u.nome,
        ...origem,
        detalhe: { via: 'recuperacao', restantes: sobrando },
      },
      agora,
    );
    return sobrando;
  });
  if (restantes === null) return registrarFalha('codigo_reutilizado');
  return { ok: true, via: 'recuperacao', codigosRecuperacaoRestantes: restantes };
}

/** Gera códigos de recuperação novos e descarta os antigos. */
export function regerarCodigosRecuperacao(db: Banco, userId: string, agora = new Date()): string[] {
  const u = usuario(db, userId);
  const registro = db.one<{ confirmado_em: string | null }>(
    'SELECT confirmado_em FROM mfa_secrets WHERE user_id = ?',
    [userId],
  );
  if (!registro?.confirmado_em) throw new Error('MFA não está ativo para este usuário.');

  const codigos = Array.from({ length: QUANTIDADE_CODIGOS_RECUPERACAO }, gerarCodigoRecuperacao);
  const quando = agora.toISOString();
  db.transacao(() => {
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): `confirmado_em` decide se
    // há o que regerar. Lido fora, um `desativarMfa` concorrente deixava esta
    // chamada gravar códigos novos para um fator que já não existe.
    const vivo = db.one<{ confirmado_em: string | null }>(
      'SELECT confirmado_em FROM mfa_secrets WHERE user_id = ?',
      [userId],
    );
    if (!vivo?.confirmado_em) throw new Error('MFA não está ativo para este usuário.');
    db.run('DELETE FROM mfa_recovery_codes WHERE user_id = ?', [userId]);
    for (const c of codigos) {
      db.run(
        'INSERT INTO mfa_recovery_codes (id, user_id, codigo_hash, criado_em) VALUES (?, ?, ?, ?)',
        [novoId('rec'), userId, hashCodigo(c), quando],
      );
    }
    registrarAutenticacao(
      db,
      {
        acao: ACAO.mfaCodigosRegerados,
        area: areaDoEscopo(u.escopo),
        userId,
        email: u.email,
        nome: u.nome,
        detalhe: { quantidade: codigos.length },
      },
      agora,
    );
  });
  return codigos;
}

/**
 * Desativa o MFA. Recusa quando o papel do usuário o torna obrigatório — a
 * equipe administrativa da Flex não escolhe ficar sem segundo fator.
 */
export function desativarMfa(
  db: Banco,
  userId: string,
  agora = new Date(),
  origem: OrigemMfa = {},
  motivo = 'desativado_pelo_usuario',
): void {
  const u = usuario(db, userId);
  if (mfaObrigatorioPara(db, userId)) {
    throw new Error('O papel deste usuário exige MFA; não é possível desativar.');
  }
  db.transacao(() => {
    db.run('DELETE FROM mfa_recovery_codes WHERE user_id = ?', [userId]);
    db.run('DELETE FROM mfa_secrets WHERE user_id = ?', [userId]);
    registrarAutenticacao(
      db,
      {
        acao: ACAO.mfaDesativado,
        area: areaDoEscopo(u.escopo),
        userId,
        email: u.email,
        nome: u.nome,
        ...origem,
        detalhe: { motivo },
      },
      agora,
    );
  });
}
