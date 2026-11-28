/**
 * Login e logout (seção 2, seção 8).
 *
 * Duas portas independentes, nunca intercambiáveis: `/central` autentica
 * usuário de escopo `CLIENTE`, `/admin` autentica usuário de escopo `FLEX`.
 * Usuário da Flex não entra pela Central e vice-versa — nem com a senha certa.
 *
 * **Mensagem neutra.** Toda falha de credencial devolve o mesmo texto ao
 * usuário. O motivo exato (e-mail desconhecido, senha errada, área errada,
 * conta inativa, sem vínculo) vai só para o log e para a trilha de auditoria.
 * Dizer "este e-mail não existe" entrega ao atacante metade do trabalho.
 *
 * **Tempo constante por desenho.** E-mail desconhecido também paga um scrypt,
 * contra um hash de descarte. Sem isso, a diferença de tempo entre "não existe"
 * e "senha errada" seria um oráculo de existência de conta.
 *
 * **Duas camadas de freio**, que medem coisas diferentes e por isso coexistem:
 *
 *  1. `lib/seguranca/limite.ts`, chamado pela rota: conta *toda* tentativa, por
 *     IP e por identidade, e protege a infraestrutura contra volume;
 *  2. o bloqueio deste módulo: conta apenas *falhas* da mesma identidade na
 *     mesma área, e zera no primeiro acerto. É o que a seção 8 chama de
 *     bloqueio por tentativas, e protege a conta específica.
 */
import { randomBytes } from 'node:crypto';
import type { Banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import { novoId } from '../dominio/id.ts';
import { gerarHashSenha, verificarSenha } from './password.ts';
import { mfaExigidoNoLogin } from './mfa.ts';
import { criarSessao, revogarSessao, type EscopoSessao, type Sessao } from './sessao.ts';
import { ACAO, registrarAutenticacao } from '../auditoria.ts';
import { perdoarIdentidade } from '../seguranca/limite.ts';
import { log } from '../log.ts';
import { RAIZ_DA_AREA, ROTA_MFA, type Area } from './rotas.ts';

export type { Area } from './rotas.ts';
export { RAIZ_DA_AREA, ROTA_LOGIN, ROTA_MFA, destinoSeguro } from './rotas.ts';

export const ESCOPO_DA_AREA: Record<Area, EscopoSessao> = {
  PAINEL: 'FLEX',
  CENTRAL: 'CLIENTE',
};

export const AREA_DO_ESCOPO: Record<EscopoSessao, Area> = {
  FLEX: 'PAINEL',
  CLIENTE: 'CENTRAL',
};

export type MotivoFalhaLogin =
  /** E-mail desconhecido ou senha errada. Os dois juntos, de propósito. */
  | 'credencial_invalida'
  /** A conta existe, mas pertence à outra porta. */
  | 'area_incorreta'
  | 'usuario_inativo'
  | 'usuario_bloqueado'
  /** Sem vínculo ativo: sem papel, sem organização, sem acesso. */
  | 'sem_vinculo'
  | 'bloqueado_por_tentativas';

export type FalhaLogin = {
  ok: false;
  motivo: MotivoFalhaLogin;
  /** Preenchido no bloqueio por tentativas. */
  esperarSegundos?: number;
};

export type ResultadoLogin =
  | {
      ok: true;
      sessao: Sessao;
      /** Token do cookie. Só existe aqui e no cookie; o banco guarda o hash. */
      token: string;
      mfaPendente: boolean;
      /** Para onde a resposta deve levar o navegador. */
      destino: string;
    }
  | FalhaLogin;

export type EntradaLogin = {
  email: string;
  senha: string;
  area: Area;
  ip?: string | null;
  userAgent?: string | null;
};

/** Mensagem única de falha de credencial. Nunca distingue os motivos. */
export const MENSAGEM_CREDENCIAL_INVALIDA =
  'E-mail ou senha incorretos. Verifique os dados e tente novamente.';

export function mensagemFalhaLogin(resultado: FalhaLogin): string {
  if (resultado.motivo === 'bloqueado_por_tentativas') {
    const minutos = Math.max(1, Math.ceil((resultado.esperarSegundos ?? 60) / 60));
    return `Muitas tentativas sem sucesso. Aguarde ${minutos} ${
      minutos === 1 ? 'minuto' : 'minutos'
    } e tente novamente, ou redefina sua senha.`;
  }
  return MENSAGEM_CREDENCIAL_INVALIDA;
}

export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Tentativas
// ---------------------------------------------------------------------------

type LinhaTentativa = {
  sucesso: number;
  ocorrido_em: string;
};

export function registrarTentativa(
  db: Banco,
  dados: {
    email: string;
    escopo: EscopoSessao;
    userId?: string | null;
    sucesso: boolean;
    motivo?: string | null;
    ip?: string | null;
    userAgent?: string | null;
  },
  agora: Date = new Date(),
): void {
  db.run(
    `INSERT INTO login_attempts
       (id, email, escopo, user_id, sucesso, motivo, ip, user_agent, ocorrido_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      novoId('tnt'),
      normalizarEmail(dados.email),
      dados.escopo,
      dados.userId ?? null,
      dados.sucesso ? 1 : 0,
      dados.motivo ?? null,
      dados.ip ?? null,
      dados.userAgent ? dados.userAgent.slice(0, 300) : null,
      agora.toISOString(),
    ],
  );
}

export type EstadoBloqueio =
  | { bloqueado: false; falhasRecentes: number }
  | { bloqueado: true; falhasRecentes: number; liberaEm: Date; esperarSegundos: number };

/**
 * Bloqueio por tentativas: N falhas na janela, contando só o que veio **depois**
 * do último acerto. Acertar a senha limpa o histórico, senão quem errou cinco
 * vezes ontem seguiria bloqueado hoje.
 *
 * A contagem é por e-mail tentado, exista a conta ou não: contar só contas
 * existentes transformaria o bloqueio em oráculo de existência.
 */
export function estadoDoBloqueio(
  db: Banco,
  email: string,
  escopo: EscopoSessao,
  agora: Date = new Date(),
): EstadoBloqueio {
  const janelaMs = config.loginBloqueioMinutos * 60_000;
  const desde = new Date(agora.getTime() - janelaMs).toISOString();

  const tentativas = db.query<LinhaTentativa>(
    `SELECT sucesso, ocorrido_em FROM login_attempts
      WHERE email = ? AND escopo = ? AND ocorrido_em >= ?
      ORDER BY ocorrido_em DESC, id DESC`,
    [normalizarEmail(email), escopo, desde],
  );

  const falhas: string[] = [];
  for (const t of tentativas) {
    if (t.sucesso === 1) break;
    falhas.push(t.ocorrido_em);
  }

  if (falhas.length < config.loginMaxTentativas) {
    return { bloqueado: false, falhasRecentes: falhas.length };
  }

  // A janela conta da falha mais recente: insistir mantém o bloqueio, mas não o
  // prolonga além da janela configurada.
  const ultima = new Date(falhas[0] as string);
  const liberaEm = new Date(ultima.getTime() + janelaMs);
  return {
    bloqueado: true,
    falhasRecentes: falhas.length,
    liberaEm,
    esperarSegundos: Math.max(1, Math.ceil((liberaEm.getTime() - agora.getTime()) / 1000)),
  };
}

// Hash de descarte: a verificação de um e-mail inexistente custa o mesmo scrypt
// que a de um e-mail real. Gerado uma vez por processo, sobre valor aleatório.
let hashDeDescarte: string | null = null;

function pagarCustoDeSenha(senha: string): void {
  hashDeDescarte ??= gerarHashSenha(randomBytes(24).toString('base64url'));
  try {
    verificarSenha(senha, hashDeDescarte);
  } catch {
    // Impossível com hash gerado aqui; engolir mantém o caminho de falha mudo.
  }
}

type LinhaUsuarioLogin = {
  id: string;
  escopo: EscopoSessao;
  nome: string;
  email: string;
  senha_hash: string;
  ativo: number;
  bloqueado_em: string | null;
};

type LinhaVinculo = {
  organization_id: string | null;
  papel: string;
  org_excluida: string | null;
};

/**
 * Autentica e abre sessão na área pedida.
 *
 * Não mexe em cookie nem em resposta HTTP: devolve a sessão e o token, e quem
 * chamou decide como entregá-los. É isso que permite testar o login inteiro
 * sem subir servidor.
 */
export function autenticar(
  db: Banco,
  entrada: EntradaLogin,
  agora: Date = new Date(),
): ResultadoLogin {
  const email = normalizarEmail(entrada.email);
  const escopo = ESCOPO_DA_AREA[entrada.area];
  const comum = { email, escopo, ip: entrada.ip, userAgent: entrada.userAgent };

  const falhar = (motivo: MotivoFalhaLogin, userId: string | null): FalhaLogin => {
    // Seção 8: a tentativa gravada e o evento que a descreve são atômicos —
    // tentativa sem trilha deixaria o bloqueio contando falha sem autor.
    db.transacao(() => {
      registrarTentativa(db, { ...comum, userId, sucesso: false, motivo }, agora);
      registrarAutenticacao(
        db,
        {
          acao: ACAO.loginFalha,
          area: entrada.area,
          userId,
          email,
          ip: entrada.ip,
          userAgent: entrada.userAgent,
          detalhe: { motivo, area: entrada.area },
        },
        agora,
      );
    });
    return { ok: false, motivo };
  };

  const bloqueio = estadoDoBloqueio(db, email, escopo, agora);
  if (bloqueio.bloqueado) {
    // Recusa por bloqueio não grava tentativa nova: se gravasse, insistir
    // empurraria a janela para sempre — negação de serviço contra o dono da conta.
    registrarAutenticacao(
      db,
      {
        acao: ACAO.loginBloqueado,
        area: entrada.area,
        email,
        ip: entrada.ip,
        userAgent: entrada.userAgent,
        detalhe: {
          motivo: 'bloqueado_por_tentativas',
          falhasRecentes: bloqueio.falhasRecentes,
          liberaEm: bloqueio.liberaEm.toISOString(),
        },
      },
      agora,
    );
    return {
      ok: false,
      motivo: 'bloqueado_por_tentativas',
      esperarSegundos: bloqueio.esperarSegundos,
    };
  }

  // `lower(email)`, e não `email = ?`: e-mail não tem caixa, e quem cadastrou
  // "Ana@Alfa.test" precisa entrar digitando "ana@alfa.test". Mesma convenção
  // de `lib/auth/recuperacao-senha.ts`.
  const usuario = db.one<LinhaUsuarioLogin>(
    `SELECT id, escopo, nome, email, senha_hash, ativo, bloqueado_em
       FROM users WHERE lower(email) = ? AND excluido_em IS NULL`,
    [email],
  );

  if (!usuario) {
    pagarCustoDeSenha(entrada.senha);
    return falhar('credencial_invalida', null);
  }

  if (usuario.escopo !== escopo) {
    // Conta da outra porta. Paga o custo da senha para não vazar, pelo tempo de
    // resposta, que "esta conta existe, mas não aqui".
    pagarCustoDeSenha(entrada.senha);
    return falhar('area_incorreta', usuario.id);
  }

  let verificacao: { ok: boolean; precisaRehash: boolean };
  try {
    verificacao = verificarSenha(entrada.senha, usuario.senha_hash);
  } catch (erro) {
    // Hash corrompido é problema de dado, não senha errada. Registra alto e
    // recusa — nunca deixa passar.
    log.error('login.hash_invalido', { userId: usuario.id, erro: String(erro) });
    return falhar('credencial_invalida', usuario.id);
  }

  if (!verificacao.ok) return falhar('credencial_invalida', usuario.id);

  if (usuario.ativo !== 1) return falhar('usuario_inativo', usuario.id);
  if (usuario.bloqueado_em) return falhar('usuario_bloqueado', usuario.id);

  const vinculo = db.one<LinhaVinculo>(
    `SELECT m.organization_id, r.chave AS papel, o.excluido_em AS org_excluida
       FROM memberships m
       JOIN roles r ON r.id = m.role_id
       LEFT JOIN organizations o ON o.id = m.organization_id
      WHERE m.user_id = ?
        AND m.revogado_em IS NULL
        AND ((? = 'FLEX' AND m.organization_id IS NULL)
          OR (? = 'CLIENTE' AND m.organization_id IS NOT NULL))
      ORDER BY m.principal DESC, m.criado_em ASC
      LIMIT 1`,
    [usuario.id, escopo, escopo],
  );

  if (!vinculo || vinculo.org_excluida) return falhar('sem_vinculo', usuario.id);

  // Senha correta com parâmetros antigos: reescreve agora, que é a única hora
  // em que a senha em texto puro está disponível. O `scrypt` fica **fora** da
  // transação porque é caro (N=2¹⁶) e puro: calculá-lo dentro seguraria o único
  // lock de escrita do SQLite pelo tempo todo do hash — e o rehash é evento de
  // massa, logo depois de subir os parâmetros, com todo mundo rehashando no
  // primeiro login.
  const hashNovo = verificacao.precisaRehash ? gerarHashSenha(entrada.senha) : null;

  // Seção 8: rehash, sessão, último acesso, tentativa e a trilha que descreve o
  // login entram juntos — sessão aberta sem evento de login não teria autor.
  const aberta = db.transacao<
    | { ok: true; sessao: Sessao; token: string; mfaExigido: boolean }
    | { ok: false; motivo: MotivoFalhaLogin }
  >(() => {
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): `ativo`, `bloqueado_em` e o
    // vínculo foram lidos lá em cima e decidem **esta** escrita, que é abrir
    // sessão. Lidos fora, quem a equipe desativasse, bloqueasse, excluísse ou
    // desvinculasse no exato instante do login entrava mesmo assim — e com
    // sessão de uma organização que já não era sua, o que é furo de isolamento
    // (seção 8), não só de permissão. A releitura é a trava.
    const confere = db.one<{ ativo: number; bloqueado_em: string | null }>(
      'SELECT ativo, bloqueado_em FROM users WHERE id = ? AND excluido_em IS NULL',
      [usuario.id],
    );
    if (!confere) return { ok: false, motivo: 'credencial_invalida' };
    if (confere.ativo !== 1) return { ok: false, motivo: 'usuario_inativo' };
    if (confere.bloqueado_em) return { ok: false, motivo: 'usuario_bloqueado' };

    const vinculoVivo = db.one<{ id: string }>(
      `SELECT m.id FROM memberships m
         LEFT JOIN organizations o ON o.id = m.organization_id
        WHERE m.user_id = ? AND m.revogado_em IS NULL
          AND m.organization_id IS ?
          AND o.excluido_em IS NULL`,
      // `IS ?` e não `= ?`: no escopo FLEX a coluna é nula, e `= NULL` não casa
      // com nada — o vínculo da equipe nunca seria encontrado.
      [usuario.id, vinculo.organization_id],
    );
    if (!vinculoVivo) return { ok: false, motivo: 'sem_vinculo' };

    // O papel também é lido aqui dentro: ele é gravado em
    // `sessions.mfa_exigido`, e lido antes do `BEGIN` quem fosse promovido a
    // papel que exige segundo fator no instante do login abria sessão com
    // `mfaExigido = false` — segundo fator contornado por uma janela
    // (seção 8). A releitura do vínculo acima confere a existência, não o
    // papel.
    // `mfaExigidoNoLogin` e não `mfaObrigatorioPara`: além do papel, conta o
    // segundo fator que a própria pessoa ativou na Central (tarefa 4.14).
    const mfaExigido = mfaExigidoNoLogin(db, usuario.id);

    if (hashNovo) {
      // Condicionado ao hash que esta verificação leu (D-212, D-272). Sem a
      // condição, um login legítimo com parâmetros antigos de scrypt,
      // concorrente a uma troca de senha, regravava o hash da senha **velha**
      // por cima da nova: a senha nova parava de funcionar em silêncio, sem
      // nenhuma linha de trilha dizendo que a coluna voltou atrás.
      const regravado = db.run(
        'UPDATE users SET senha_hash = ?, atualizado_em = ? WHERE id = ? AND senha_hash = ?',
        [hashNovo, agora.toISOString(), usuario.id, usuario.senha_hash],
      ).alteradas;
      // Perder esta corrida **não** derruba o login. O rehash é melhoria de
      // parâmetros, não autenticação: a senha já foi verificada contra o hash
      // que valia. E `alteradas = 0` não quer dizer "a senha mudou" — quer
      // dizer "o hash mudou", o que acontece também quando outro login da
      // **mesma** senha rehashou primeiro (o sal é novo a cada hash), caso
      // comum na campanha de rehash em massa que o comentário acima descreve.
      // Recusar aqui gravaria tentativa falha e bloquearia a conta de quem
      // digitou a senha certa, que é a negação de serviço que o `limite.ts`
      // proíbe. Quem ganhou a corrida já gravou um hash válido.
      if (regravado !== 1) {
        log.warn('login.rehash_corrida_perdida', { userId: usuario.id });
      }
    }

    const criada = criarSessao(
      db,
      {
        userId: usuario.id,
        escopo,
        organizationId: vinculo.organization_id,
        mfaExigido,
        ip: entrada.ip ?? null,
        userAgent: entrada.userAgent ?? null,
      },
      agora,
    );

    db.run('UPDATE users SET ultimo_acesso_em = ? WHERE id = ?', [agora.toISOString(), usuario.id]);

    registrarTentativa(db, { ...comum, userId: usuario.id, sucesso: true }, agora);
    // Quem provou quem é não segue pagando pelas tentativas erradas anteriores.
    perdoarIdentidade(db, 'login', email);

    registrarAutenticacao(
      db,
      {
        acao: ACAO.loginSucesso,
        area: entrada.area,
        userId: usuario.id,
        email: usuario.email,
        nome: usuario.nome,
        organizationId: vinculo.organization_id,
        sessaoId: criada.sessao.id,
        ip: entrada.ip,
        userAgent: entrada.userAgent,
        detalhe: { papel: vinculo.papel, mfaExigido },
      },
      agora,
    );

    return { ok: true as const, ...criada, mfaExigido };
  });

  // Quem perdeu a corrida para a equipe não tem sessão: a transação não gravou
  // nada, e a recusa segue o caminho normal de falha, com tentativa e trilha.
  if (!aberta.ok) return falhar(aberta.motivo, usuario.id);
  const { sessao, token, mfaExigido } = aberta;

  return {
    ok: true,
    sessao,
    token,
    mfaPendente: mfaExigido,
    destino: mfaExigido ? ROTA_MFA[entrada.area] : RAIZ_DA_AREA[entrada.area],
  };
}

/** Encerra a sessão e deixa o rastro. Idempotente: sessão já revogada não falha. */
export function encerrarSessao(db: Banco, sessao: Sessao, agora: Date = new Date()): void {
  // Seção 8: revogação e trilha do logout numa transação só, para não existir
  // sessão encerrada sem o evento que diz quem a encerrou e quando.
  db.transacao(() => {
    revogarSessao(db, sessao.id, 'logout', agora);

    const usuario = db.one<{ email: string; nome: string }>(
      'SELECT email, nome FROM users WHERE id = ?',
      [sessao.user_id],
    );

    registrarAutenticacao(
      db,
      {
        acao: ACAO.logout,
        area: AREA_DO_ESCOPO[sessao.escopo],
        userId: sessao.user_id,
        email: usuario?.email ?? null,
        nome: usuario?.nome ?? null,
        organizationId: sessao.organization_id,
        sessaoId: sessao.id,
        ip: sessao.ip,
        userAgent: sessao.user_agent,
      },
      agora,
    );
  });
}
