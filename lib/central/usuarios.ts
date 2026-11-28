/**
 * Usuários e permissões da empresa, na Central (seção 5.3; tarefa 4.8).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela administra, e o que ela não administra
 * ---------------------------------------------------------------------------
 * Os vínculos (`memberships`) da **empresa da sessão** com usuários de escopo
 * CLIENTE. Não administra a equipe da Flex — isso é `permissao.gerenciar`, no
 * Painel, área PAINEL — e não administra os usuários do produto de leilões, que
 * a seção 5.3 deixa explicitamente no back-end do próprio produto.
 *
 * ---------------------------------------------------------------------------
 * Convite, e não criação de conta
 * ---------------------------------------------------------------------------
 * Quem administra a conta não escolhe a senha de outra pessoa: o convite guarda
 * a intenção (este e-mail, neste perfil, até esta hora) e a conta nasce no
 * aceite, quando a pessoa convidada define a senha dela. O banco guarda só o
 * sha256 do token do link, como nas outras tabelas de credencial (seção 8).
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252): escopo
 * `CLIENTE` mais `usuario.ler` para ler e `usuario.gerenciar` para alterar.
 * As duas chaves são de área `AMBAS`, então o escopo é conferido à parte — sem
 * ele, uma sessão da Flex com `usuario.gerenciar` passaria por aqui e
 * administraria o quadro de um cliente pela porta errada.
 *
 * O recorte por empresa é do repositório. Nenhuma função aceita id de empresa;
 * o id que chega da requisição é **do vínculo ou do convite**, e os dois são
 * buscados pelo repositório, que recusa linha de outra empresa antes de a
 * função decidir qualquer coisa.
 *
 * ---------------------------------------------------------------------------
 * Três travas que valem mesmo para quem tem a permissão
 * ---------------------------------------------------------------------------
 *  1. **ninguém se bloqueia**: bloquear a própria conta é recusado. Trocar o
 *     próprio perfil, ao contrário, é permitido — "estou saindo do financeiro"
 *     é pedido legítimo —, e quem segura o estrago aí é a trava 2;
 *  2. **a empresa nunca fica sem administrador**: rebaixar ou bloquear o último
 *     administrador ativo é recusado. É esta, e não a trava 1, a regra que
 *     impede a empresa de perder o acesso à própria conta, e a contagem é
 *     relida **dentro** da transação — fora dela, dois administradores
 *     rebaixando (ou bloqueando) um ao outro ao mesmo tempo passavam os dois;
 *  3. **só perfil atribuível**: o perfil pedido é conferido contra
 *     `PERFIS_ATRIBUIVEIS`. Papel da Flex vindo da requisição é recusado, e
 *     `CLIENTE_REPRESENTANTE_LEGAL` também: ele carrega `contrato.aceitar`, e
 *     oferecê-lo deixaria o administrador se dar o poder de aceitar contrato
 *     em nome da empresa.
 */
import { randomBytes } from 'node:crypto';
import { config } from '../config/ambiente.ts';
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import { gerarHashSenha, validarForcaSenha } from '../auth/password.ts';
import { hashToken, revogarSessoesDoUsuario } from '../auth/sessao.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { novoId } from '../dominio/id.ts';
import { eEnderecoPlausivel } from '../integracoes/email/porta.ts';
import { enviarEmail } from '../integracoes/email/index.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
  LIMITE_CONVITE,
  PERFIS_ATRIBUIVEIS,
  PERFIS_DA_EMPRESA,
  ROTULO_PERFIL,
  type PerfilAtribuivel,
  type PerfilDaEmpresa,
} from './usuarios-tipos.ts';

export {
  CAMPO_ACEITE,
  CAMPO_USUARIO,
  LIMITE_CONVITE,
  PERFIS_ATRIBUIVEIS,
  PERFIS_DA_EMPRESA,
  ROTULO_PERFIL,
  type PerfilAtribuivel,
  type PerfilDaEmpresa,
} from './usuarios-tipos.ts';

export const ACAO_USUARIO = {
  convidado: 'central.usuario.convidado',
  conviteSubstituido: 'central.usuario.convite_substituido',
  conviteCancelado: 'central.usuario.convite_cancelado',
  conviteAceito: 'central.usuario.convite_aceito',
  perfilAlterado: 'central.usuario.perfil_alterado',
  bloqueado: 'central.usuario.bloqueado',
  reativado: 'central.usuario.reativado',
  sessoesEncerradas: 'central.usuario.sessoes_encerradas',
} as const;

const ENTIDADE_CONVITE = 'convites_usuario';
const ENTIDADE_VINCULO = 'memberships';

/** Escrita auditada: quem fez e de onde. O mesmo formato das outras bordas. */
export type Escrita = { ator: Ator; origem: Origem };

export type Escopo = { db: Banco; ctx: Contexto };

// ---------------------------------------------------------------------------
// Perfis
// ---------------------------------------------------------------------------

function ePerfilDaEmpresa(valor: unknown): valor is PerfilDaEmpresa {
  return typeof valor === 'string' && (PERFIS_DA_EMPRESA as readonly string[]).includes(valor);
}

/**
 * O perfil pode ser **atribuído** pela empresa?
 *
 * `CLIENTE_REPRESENTANTE_LEGAL` não pode: ele carrega `contrato.aceitar`, e
 * quem o exerce é quem tem poderes no contrato social. Sem esta conferência, o
 * administrador se põe nesse perfil pela própria tela e passa a aceitar
 * contrato em nome da empresa — o que a revisão da tarefa 3.14b já havia
 * fechado em `lib/contratos/formalizacao.ts`. A troca de representante legal é
 * pedido de alteração de dado sensível (tarefa 4.4), decidido pela Flex.
 */
function ePerfilAtribuivel(valor: unknown): valor is PerfilAtribuivel {
  return typeof valor === 'string' && (PERFIS_ATRIBUIVEIS as readonly string[]).includes(valor);
}

/** Rótulo curto de um papel. Papel fora da lista aparece pela própria chave. */
export function rotuloDoPerfil(chave: string): string {
  return ePerfilDaEmpresa(chave) ? ROTULO_PERFIL[chave].titulo : chave;
}

/**
 * `role_id` de um perfil, lido da tabela.
 *
 * A consulta cobra `escopo = 'CLIENTE'` no próprio `WHERE`, e não só a lista em
 * código: se uma migração futura mudar o escopo de um papel, a trava continua
 * valendo sem depender de alguém lembrar de atualizar duas listas.
 */
function papelDaEmpresa(db: Banco, perfil: PerfilDaEmpresa): string | null {
  const linha = db.one<{ id: string }>(
    "SELECT id FROM roles WHERE chave = ? AND escopo = 'CLIENTE'",
    [perfil],
  );
  return linha?.id ?? null;
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type MembroDaEmpresa = {
  /** Id do vínculo — é o que os formulários desta tela mandam de volta. */
  vinculoId: string;
  nome: string;
  email: string;
  cargo: string | null;
  perfil: string;
  rotuloPerfil: string;
  /** `true` quando é a pessoa que está olhando a tela. */
  souEu: boolean;
  /** O vínculo principal é o do representante que abriu o cadastro. */
  principal: boolean;
  ativo: boolean;
  bloqueadoEm: string | null;
  motivoBloqueio: string | null;
  emailConfirmado: boolean;
  ultimoAcessoEm: string | null;
  /** Quantas sessões dessa pessoa estão abertas agora. */
  sessoesAbertas: number;
  desdeEm: string;
};

export type ConvitePendente = {
  id: string;
  nome: string;
  email: string;
  perfil: string;
  rotuloPerfil: string;
  criadoEm: string;
  expiraEm: string;
  /** `true` quando o prazo já passou: o link não vale mais. */
  expirado: boolean;
  convidadoPor: string | null;
};

export type ItemDoHistoricoDeUsuarios = {
  id: string;
  quando: string;
  acao: string;
  /** Pessoa ou e-mail a que o evento se refere, já em texto. */
  sobre: string | null;
  de: string | null;
  para: string | null;
  autor: string | null;
};

export type MeusUsuarios = {
  podeGerenciar: boolean;
  /** Vínculo de quem está olhando, para a tela não oferecer ação sobre si. */
  meuVinculoId: string | null;
  membros: MembroDaEmpresa[];
  convites: ConvitePendente[];
  historico: ItemDoHistoricoDeUsuarios[];
  historicoTotal: number;
  /** Quantos administradores ativos a empresa tem. Explica a trava da tela. */
  administradoresAtivos: number;
  /** Quantas horas o link do convite vale, para a tela dizer o prazo. */
  validadeDoConviteHoras: number;
};

type LinhaMembro = {
  vinculo_id: string;
  user_id: string;
  nome: string;
  email: string;
  cargo: string | null;
  perfil: string;
  principal: number;
  ativo: number;
  bloqueado_em: string | null;
  motivo_bloqueio: string | null;
  email_confirmado_em: string | null;
  ultimo_acesso_em: string | null;
  sessoes_abertas: number;
  criado_em: string;
};

/** Guarda de leitura desta tela. */
function exigirLeitura(ctx: Contexto): void {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, 'usuario.ler');
}

/** Guarda de escrita. Separada porque os perfis divergem aí: só o admin tem. */
function exigirGestao(ctx: Contexto): void {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, 'usuario.gerenciar');
}

export function podeGerenciarUsuarios(ctx: Contexto): boolean {
  return ctx.escopo === 'CLIENTE' && pode(ctx, 'usuario.gerenciar');
}

/**
 * Quem tem acesso à Central pela empresa da sessão.
 *
 * A contagem de sessões abertas é subconsulta correlacionada, e não um `JOIN`
 * com `GROUP BY`: o `JOIN` multiplicaria a linha da pessoa por sessão e a
 * contagem de administradores ativos passaria a contar sessão, não gente.
 *
 * A junção repete o recorte por empresa (`s.organization_id = m.organization_id`)
 * de propósito: a sessão carrega a organização ativa, e contar sessão sem esse
 * predicado somaria sessões que a pessoa tivesse em outra empresa.
 */
export function membrosDaEmpresa(
  db: Banco,
  ctx: Contexto,
  agora: Date = new Date(),
): MembroDaEmpresa[] {
  exigirLeitura(ctx);

  const linhas = repositorio(db, ctx).consultaCrua<LinhaMembro>(
    `SELECT m.id AS vinculo_id, m.user_id, m.principal, m.criado_em,
            u.nome, u.email, u.cargo, u.ativo, u.bloqueado_em, u.motivo_bloqueio,
            u.email_confirmado_em, u.ultimo_acesso_em,
            r.chave AS perfil,
            (SELECT COUNT(*) FROM sessions s
              WHERE s.user_id = m.user_id
                AND s.organization_id = m.organization_id
                AND s.revogada_em IS NULL
                AND s.expira_em > ?) AS sessoes_abertas
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       JOIN roles r ON r.id = m.role_id
      WHERE m.organization_id = ?
        AND m.revogado_em IS NULL
        AND u.excluido_em IS NULL
      ORDER BY u.nome COLLATE NOCASE ASC`,
    [agora.toISOString(), orgIdObrigatorio(ctx)],
    { tabela: 'memberships' },
  );

  return linhas.map((l) => ({
    vinculoId: String(l.vinculo_id),
    nome: String(l.nome),
    email: String(l.email),
    cargo: l.cargo ?? null,
    perfil: String(l.perfil),
    rotuloPerfil: rotuloDoPerfil(String(l.perfil)),
    souEu: String(l.user_id) === ctx.userId,
    principal: Number(l.principal) === 1,
    ativo: Number(l.ativo) === 1 && l.bloqueado_em === null,
    bloqueadoEm: l.bloqueado_em ?? null,
    motivoBloqueio: l.motivo_bloqueio ?? null,
    emailConfirmado: l.email_confirmado_em !== null,
    ultimoAcessoEm: l.ultimo_acesso_em ?? null,
    sessoesAbertas: Number(l.sessoes_abertas ?? 0),
    desdeEm: String(l.criado_em),
  }));
}

/** Convites abertos: nem aceitos, nem cancelados. Inclui os já vencidos. */
export function convitesPendentes(
  db: Banco,
  ctx: Contexto,
  agora: Date = new Date(),
): ConvitePendente[] {
  exigirLeitura(ctx);

  const limite = agora.toISOString();
  const linhas = repositorio(db, ctx).consultaCrua<{
    id: string;
    nome: string;
    email: string;
    perfil: string;
    criado_em: string;
    expira_em: string;
    convidado_por: string | null;
  }>(
    `SELECT c.id, c.nome, c.email, c.criado_em, c.expira_em,
            r.chave AS perfil, u.nome AS convidado_por
       FROM convites_usuario c
       JOIN roles r ON r.id = c.role_id
       LEFT JOIN users u ON u.id = c.convidado_por_user_id
      WHERE c.organization_id = ?
        AND c.aceito_em IS NULL
        AND c.cancelado_em IS NULL
      ORDER BY c.criado_em DESC`,
    [orgIdObrigatorio(ctx)],
    { tabela: 'convites_usuario' },
  );

  return linhas.map((l) => ({
    id: String(l.id),
    nome: String(l.nome),
    email: String(l.email),
    perfil: String(l.perfil),
    rotuloPerfil: rotuloDoPerfil(String(l.perfil)),
    criadoEm: String(l.criado_em),
    expiraEm: String(l.expira_em),
    expirado: String(l.expira_em) <= limite,
    convidadoPor: l.convidado_por ?? null,
  }));
}

const ACOES_DO_HISTORICO: readonly string[] = [
  ACAO_USUARIO.convidado,
  ACAO_USUARIO.conviteSubstituido,
  ACAO_USUARIO.conviteCancelado,
  ACAO_USUARIO.conviteAceito,
  ACAO_USUARIO.perfilAlterado,
  ACAO_USUARIO.bloqueado,
  ACAO_USUARIO.reativado,
  ACAO_USUARIO.sessoesEncerradas,
];

const MARCAS_DO_HISTORICO = ACOES_DO_HISTORICO.map(() => '?').join(', ');

function parametrosDoHistorico(ctx: Contexto): Parametro[] {
  return [orgIdObrigatorio(ctx), ...ACOES_DO_HISTORICO];
}

/** Quantos eventos de gestão de acesso a empresa já tem. */
export function totalDoHistoricoDeUsuarios(db: Banco, ctx: Contexto): number {
  exigirLeitura(ctx);

  const linha = repositorio(db, ctx).consultaCrua<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM audit_log
      WHERE organization_id = ?
        AND acao IN (${MARCAS_DO_HISTORICO})`,
    parametrosDoHistorico(ctx),
    { tabela: 'audit_log' },
  )[0];

  return Number(linha?.total ?? 0);
}

const RELATO_DO_HISTORICO: Record<string, string> = {
  [ACAO_USUARIO.convidado]: 'convite enviado',
  [ACAO_USUARIO.conviteSubstituido]: 'convite anterior substituído',
  [ACAO_USUARIO.conviteCancelado]: 'convite cancelado',
  [ACAO_USUARIO.conviteAceito]: 'convite aceito, conta criada',
  [ACAO_USUARIO.perfilAlterado]: 'perfil alterado',
  [ACAO_USUARIO.bloqueado]: 'acesso bloqueado',
  [ACAO_USUARIO.reativado]: 'acesso reativado',
  [ACAO_USUARIO.sessoesEncerradas]: 'sessões encerradas',
};

/**
 * Histórico da gestão de acesso.
 *
 * Lê `audit_log` pelo mesmo desenho de `historicoDeContatos`: o que sai daqui é
 * **um recorte** da trilha — só a organização da sessão, só as oito ações desta
 * tela, sem e-mail nem IP do ator. A pessoa a que o evento se refere está em
 * `detalhe`, que é texto JSON gravado pela própria escrita; a leitura dele
 * tolera formato velho e devolve `null` em vez de derrubar o render.
 */
export function historicoDeUsuarios(
  db: Banco,
  ctx: Contexto,
  limite = 20,
): ItemDoHistoricoDeUsuarios[] {
  exigirLeitura(ctx);

  const linhas = repositorio(db, ctx).consultaCrua<{
    id: string;
    ocorrido_em: string;
    acao: string;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
    ator_nome: string | null;
  }>(
    `SELECT a.id, a.ocorrido_em, a.acao, a.valor_anterior, a.valor_novo, a.detalhe, a.ator_nome
       FROM audit_log a
      WHERE a.organization_id = ?
        AND a.acao IN (${MARCAS_DO_HISTORICO})
      ORDER BY a.ocorrido_em DESC, a.id DESC
      LIMIT ?`,
    [...parametrosDoHistorico(ctx), limite],
    { tabela: 'audit_log' },
  );

  return linhas.map((l) => ({
    id: String(l.id),
    quando: String(l.ocorrido_em),
    acao: RELATO_DO_HISTORICO[String(l.acao)] ?? 'mudança de acesso',
    sobre: sobreDoDetalhe(l.detalhe),
    de: l.valor_anterior ?? null,
    para: l.valor_novo ?? null,
    autor: l.ator_nome ?? null,
  }));
}

/** Nome (ou e-mail) de quem o evento descreve, lido do detalhe da trilha. */
function sobreDoDetalhe(detalhe: string | null): string | null {
  if (!detalhe) return null;
  try {
    const dados = JSON.parse(detalhe) as Record<string, unknown>;
    const alvo = dados.pessoa ?? dados.email;
    return typeof alvo === 'string' && alvo !== '' ? alvo : null;
  } catch {
    return null;
  }
}

/** Visão completa da tela, com uma guarda por leitura e um recorte só. */
export function meusUsuarios(
  db: Banco,
  ctx: Contexto,
  agora: Date = new Date(),
): MeusUsuarios {
  exigirLeitura(ctx);

  const membros = membrosDaEmpresa(db, ctx, agora);
  const eu = membros.find((m) => m.souEu) ?? null;

  return {
    podeGerenciar: podeGerenciarUsuarios(ctx),
    meuVinculoId: eu?.vinculoId ?? null,
    membros,
    convites: convitesPendentes(db, ctx, agora),
    historico: historicoDeUsuarios(db, ctx),
    historicoTotal: totalDoHistoricoDeUsuarios(db, ctx),
    administradoresAtivos: membros.filter((m) => m.perfil === 'CLIENTE_ADMIN' && m.ativo).length,
    validadeDoConviteHoras: config.conviteValidadeHoras,
  };
}

// ---------------------------------------------------------------------------
// Escrita — vocabulário de recusa
// ---------------------------------------------------------------------------

export type MotivoRecusaUsuario =
  | 'sem_permissao'
  | 'perfil_desconhecido'
  | 'sem_vinculo'
  | 'sem_convite'
  | 'eu_mesmo'
  | 'ultimo_administrador'
  | 'email_em_uso'
  | 'limite_de_convites'
  | 'invalido';

export const MENSAGEM_RECUSA_USUARIO: Record<MotivoRecusaUsuario, string> = {
  sem_permissao:
    'Seu perfil não administra o acesso da empresa. Fale com quem administra a conta da sua empresa na Central.',
  perfil_desconhecido:
    'Esse perfil não pode ser atribuído por aqui. Escolha um da lista. O perfil de representante legal vem do contrato social e muda por pedido de alteração de dado cadastral.',
  sem_vinculo:
    'Essa pessoa já não tem acesso pela sua empresa. Recarregue a página para ver quem tem acesso agora.',
  sem_convite:
    'Esse convite já foi aceito ou cancelado. Recarregue a página para ver os convites abertos.',
  eu_mesmo:
    'Você não bloqueia o seu próprio acesso. Peça a outro administrador da empresa, ou fale com a equipe Flex.',
  ultimo_administrador:
    'A empresa ficaria sem nenhum administrador. Dê o perfil de administrador a outra pessoa antes de mudar este.',
  email_em_uso:
    'Esse e-mail já tem conta na plataforma. Se a pessoa é da sua empresa e perdeu o acesso, procure-a na lista acima; se não aparece, fale com a equipe Flex.',
  limite_de_convites:
    'Sua empresa já enviou muitos convites nas últimas 24 horas. Tente de novo mais tarde.',
  invalido: 'Confira os campos marcados.',
};

type Recusa = { ok: false; motivo: MotivoRecusaUsuario; erros?: Record<string, string> };

function recusa(motivo: MotivoRecusaUsuario, erros?: Record<string, string>): Recusa {
  return { ok: false, motivo, erros };
}

// ---------------------------------------------------------------------------
// Escrita — convite
// ---------------------------------------------------------------------------

export type EntradaConvite = { nome: string; email: string; perfil: string };

export type ResultadoConvite =
  | { ok: true; email: string; substituiu: boolean }
  | Recusa;

function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

export function validarConvite(entrada: EntradaConvite): {
  erros: Record<string, string>;
  nome: string;
  email: string;
  perfil: PerfilAtribuivel | null;
} {
  const erros: Record<string, string> = {};

  const nome = limpar(entrada.nome);
  if (nome === '') erros.nome = 'Informe o nome de quem vai receber o convite.';
  else if (nome.length > LIMITE_CONVITE.nome) {
    erros.nome = `Use até ${LIMITE_CONVITE.nome} caracteres.`;
  }

  const email = limpar(entrada.email).toLowerCase();
  if (email === '') erros.email = 'Informe o e-mail de quem vai receber o convite.';
  else if (email.length > LIMITE_CONVITE.email || !eEnderecoPlausivel(email)) {
    erros.email = 'Esse e-mail não parece válido.';
  }

  const perfil = ePerfilAtribuivel(entrada.perfil) ? entrada.perfil : null;
  if (perfil === null) erros.perfil = 'Escolha o perfil desta pessoa.';

  return { erros, nome, email, perfil };
}

/**
 * Convida alguém para a Central da empresa da sessão (seção 5.3).
 *
 * O e-mail sai **depois** da transação, e a trilha entra **dentro** dela: o
 * token já existe no banco quando o provedor é chamado, e um processo que morra
 * durante o `await` não deixa link válido sem registro de quem o pediu — é a
 * mesma ordem de `solicitarRedefinicao`, e pelo mesmo motivo.
 *
 * O limite por janela é relido dentro da transação (D-212, D-264): lido só
 * fora, dois pedidos simultâneos no último lugar da janela passariam os dois.
 */
export async function convidarUsuario(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaConvite,
  escrita: Escrita,
  agora: Date = new Date(),
): Promise<ResultadoConvite> {
  exigirLeitura(ctx);
  if (!podeGerenciarUsuarios(ctx)) return recusa('sem_permissao');

  const { erros, nome, email, perfil } = validarConvite(entrada);
  if (Object.keys(erros).length > 0) return recusa('invalido', erros);
  if (perfil === null) return recusa('perfil_desconhecido');

  const roleId = papelDaEmpresa(db, perfil);
  if (roleId === null) return recusa('perfil_desconhecido');

  // E-mail é único na plataforma inteira (`idx_users_email`): convite para
  // endereço que já tem conta nunca poderia ser aceito, então é recusado aqui,
  // onde dá para explicar o que fazer. A consulta não diz de qual empresa é a
  // conta — isso transformaria o formulário em consulta de base de usuários.
  const jaTemConta = db.one<{ id: string }>(
    'SELECT id FROM users WHERE lower(email) = ? AND excluido_em IS NULL',
    [email],
  );
  if (jaTemConta) return recusa('email_em_uso');

  const orgId = orgIdObrigatorio(ctx);
  const inicioDaJanela = new Date(agora.getTime() - 24 * 60 * 60_000).toISOString();
  const id = novoId('cvt');
  const token = randomBytes(32).toString('base64url');
  const expiraEm = new Date(agora.getTime() + config.conviteValidadeHoras * 60 * 60_000);
  const iso = agora.toISOString();

  const resultado = db.transacao(() => {
    const recentes = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM convites_usuario WHERE organization_id = ? AND criado_em >= ?',
      [orgId, inicioDaJanela],
    );
    if ((recentes?.total ?? 0) >= config.conviteMaxPorDia) return { limite: true as const };

    // Convidar de novo o mesmo endereço substitui o convite aberto: um link
    // válido por vez, como no reset de senha. É também o que o índice único de
    // convites abertos exige — sem isto, o INSERT abaixo falharia.
    const aberto = db.one<{ id: string }>(
      `SELECT id FROM convites_usuario
        WHERE organization_id = ? AND email = ? AND aceito_em IS NULL AND cancelado_em IS NULL`,
      [orgId, email],
    );
    if (aberto) {
      db.run(
        `UPDATE convites_usuario
            SET cancelado_em = ?, cancelado_por_user_id = ?, motivo_cancelamento = 'SUBSTITUIDO'
          WHERE id = ? AND organization_id = ?`,
        [iso, ctx.userId, aberto.id, orgId],
      );
      registrarEvento(
        db,
        {
          ...escrita,
          organizationId: orgId,
          acao: ACAO_USUARIO.conviteSubstituido,
          entidade: ENTIDADE_CONVITE,
          entidadeId: aberto.id,
          detalhe: { email, pessoa: nome, substituidoPor: id },
        },
        agora,
      );
    }

    db.run(
      `INSERT INTO convites_usuario
         (id, organization_id, email, nome, role_id, token_hash, convidado_por_user_id,
          criado_em, expira_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, orgId, email, nome, roleId, hashToken(token), ctx.userId, iso, expiraEm.toISOString()],
    );

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_USUARIO.convidado,
        entidade: ENTIDADE_CONVITE,
        entidadeId: id,
        campo: 'perfil',
        valorNovo: ROTULO_PERFIL[perfil].titulo,
        // O token nunca entra na trilha: o que fica registrado é o convite.
        detalhe: { email, pessoa: nome, expiraEm: expiraEm.toISOString() },
      },
      agora,
    );

    return { limite: false as const, substituiu: aberto !== null };
  });

  if (resultado.limite) return recusa('limite_de_convites');

  const empresa = db.one<{ razao_social: string }>(
    'SELECT razao_social FROM organizations WHERE id = ?',
    [orgId],
  );
  const url = `${config.appUrl}/central/convite?token=${encodeURIComponent(token)}`;

  await enviarEmail({
    para: { email, nome },
    assunto: `Convite para a Central do Cliente — ${empresa?.razao_social ?? 'FlexAuction'}`,
    etiqueta: 'usuario.convite',
    // Um convite, um e-mail: a chave inclui o id do convite.
    chaveIdempotencia: `usuario.convite:${id}`,
    texto: [
      `Olá, ${nome}.`,
      '',
      `${escrita.ator.nome ?? 'A sua empresa'} liberou um acesso para você na Central do Cliente ` +
        `da FlexAuction, em nome de ${empresa?.razao_social ?? 'sua empresa'}.`,
      `Perfil: ${ROTULO_PERFIL[perfil].titulo} — ${ROTULO_PERFIL[perfil].apoio}`,
      '',
      `Para criar a sua senha e entrar, acesse: ${url}`,
      '',
      `O link vale por ${config.conviteValidadeHoras} horas e só pode ser usado uma vez.`,
      'Se você não esperava este convite, ignore esta mensagem e avise quem administra a conta da empresa.',
    ].join('\n'),
  });

  return { ok: true, email, substituiu: resultado.substituiu };
}

export type ResultadoCancelamento = { ok: true; email: string; nome: string } | Recusa;

/** Cancela um convite aberto. O link para de valer na hora. */
export function cancelarConvite(
  db: Banco,
  ctx: Contexto,
  conviteId: string,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoCancelamento {
  exigirLeitura(ctx);
  if (!podeGerenciarUsuarios(ctx)) return recusa('sem_permissao');

  const orgId = orgIdObrigatorio(ctx);
  // Pelo repositório: convite de outra empresa não é encontrado, e não há
  // ramo deste código que chegue a vê-lo.
  const convite = repositorio(db, ctx).um<{
    id: string;
    email: string;
    nome: string;
    aceito_em: string | null;
    cancelado_em: string | null;
  }>(ENTIDADE_CONVITE, conviteId, {
    colunas: ['id', 'email', 'nome', 'aceito_em', 'cancelado_em'],
  });

  if (!convite || convite.aceito_em !== null || convite.cancelado_em !== null) {
    return recusa('sem_convite');
  }

  const iso = agora.toISOString();
  const feito = db.transacao(() => {
    const alteradas = db.run(
      `UPDATE convites_usuario
          SET cancelado_em = ?, cancelado_por_user_id = ?, motivo_cancelamento = 'CANCELADO'
        WHERE id = ? AND organization_id = ? AND aceito_em IS NULL AND cancelado_em IS NULL`,
      [iso, ctx.userId, conviteId, orgId],
    ).alteradas;
    if (alteradas === 0) return false;

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_USUARIO.conviteCancelado,
        entidade: ENTIDADE_CONVITE,
        entidadeId: conviteId,
        detalhe: { email: convite.email, pessoa: convite.nome },
      },
      agora,
    );
    return true;
  });

  if (!feito) return recusa('sem_convite');
  return { ok: true, email: String(convite.email), nome: String(convite.nome) };
}

// ---------------------------------------------------------------------------
// Escrita — pessoas que já têm acesso
// ---------------------------------------------------------------------------

type LinhaVinculo = {
  id: string;
  user_id: string;
  role_id: string;
  perfil: string;
  nome: string;
  email: string;
  ativo: number;
  bloqueado_em: string | null;
};

/**
 * Vínculo ativo da empresa da sessão, com a pessoa e o papel.
 *
 * O `JOIN` não passa pelo repositório porque precisa de `users` e `roles`, mas
 * o filtro por empresa está no `WHERE` e o id da empresa vem de
 * `orgIdObrigatorio` — nunca da requisição.
 */
function vinculoDaEmpresa(db: Banco, ctx: Contexto, vinculoId: string): LinhaVinculo | null {
  const linhas = repositorio(db, ctx).consultaCrua<LinhaVinculo>(
    `SELECT m.id, m.user_id, m.role_id, r.chave AS perfil,
            u.nome, u.email, u.ativo, u.bloqueado_em
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       JOIN roles r ON r.id = m.role_id
      WHERE m.id = ?
        AND m.organization_id = ?
        AND m.revogado_em IS NULL
        AND u.excluido_em IS NULL`,
    [vinculoId, orgIdObrigatorio(ctx)],
    { tabela: 'memberships' },
  );
  return linhas[0] ?? null;
}

/** Quantos administradores ativos a empresa tem agora, fora o vínculo dado. */
function outrosAdministradoresAtivos(db: Banco, ctx: Contexto, vinculoId: string): number {
  const linha = repositorio(db, ctx).consultaCrua<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       JOIN roles r ON r.id = m.role_id
      WHERE m.organization_id = ?
        AND m.revogado_em IS NULL
        AND m.id <> ?
        AND u.excluido_em IS NULL
        AND u.ativo = 1
        AND u.bloqueado_em IS NULL
        AND r.chave = 'CLIENTE_ADMIN'`,
    [orgIdObrigatorio(ctx), vinculoId],
    { tabela: 'memberships' },
  )[0];
  return Number(linha?.total ?? 0);
}

export type ResultadoMembro =
  | { ok: true; pessoa: string; mudou: boolean; perfil?: string; sessoes?: number }
  | Recusa;

/**
 * Troca o perfil de quem já tem acesso (seção 5.3, "definir perfis").
 *
 * A troca é no vínculo, não no usuário: a pessoa é a mesma, o que muda é o que
 * ela exerce **nesta** empresa. As sessões abertas dela continuam valendo, e
 * isso não é descuido: `contextoDaSessao` relê o vínculo a cada requisição, de
 * modo que o perfil novo passa a valer na próxima tela que ela abrir.
 *
 * Trocar o **próprio** perfil é permitido: quem administra a conta pode estar
 * passando o bastão. O que não é permitido é a empresa ficar sem administrador,
 * e é a conferência do último administrador ativo — logo abaixo — que decide
 * isso, tanto para si quanto para outra pessoa.
 */
export function definirPerfilDoMembro(
  db: Banco,
  ctx: Contexto,
  vinculoId: string,
  perfilPedido: string,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoMembro {
  exigirLeitura(ctx);
  if (!podeGerenciarUsuarios(ctx)) return recusa('sem_permissao');

  const perfil = ePerfilAtribuivel(perfilPedido) ? perfilPedido : null;
  if (perfil === null) return recusa('perfil_desconhecido');

  const vinculo = vinculoDaEmpresa(db, ctx, vinculoId);
  if (!vinculo) return recusa('sem_vinculo');

  const roleId = papelDaEmpresa(db, perfil);
  if (roleId === null) return recusa('perfil_desconhecido');

  const anterior = String(vinculo.perfil);
  if (anterior === perfil) {
    return { ok: true, pessoa: String(vinculo.nome), mudou: false, perfil: rotuloDoPerfil(perfil) };
  }

  // Leitura fora da transação só para recusar cedo, sem abrir transação à toa.
  // Quem decide é a releitura lá dentro.
  if (anterior === 'CLIENTE_ADMIN' && outrosAdministradoresAtivos(db, ctx, vinculoId) === 0) {
    return recusa('ultimo_administrador');
  }

  const orgId = orgIdObrigatorio(ctx);
  const feito = db.transacao(() => {
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264). A contagem decide se a
    // empresa continua com administrador, e lida só fora dela duas
    // requisições simultâneas — cada administrador rebaixando o outro —
    // passavam as duas conferências e deixavam a empresa com zero. O `role_id`
    // no WHERE do UPDATE protege a linha, não a contagem.
    if (anterior === 'CLIENTE_ADMIN' && outrosAdministradoresAtivos(db, ctx, vinculoId) === 0) {
      return 'ultimo_administrador' as const;
    }

    const alteradas = db.run(
      `UPDATE memberships SET role_id = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ? AND revogado_em IS NULL AND role_id = ?`,
      [roleId, agora.toISOString(), vinculoId, orgId, vinculo.role_id],
    ).alteradas;
    if (alteradas === 0) return false;

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_USUARIO.perfilAlterado,
        entidade: ENTIDADE_VINCULO,
        entidadeId: vinculoId,
        campo: 'perfil',
        valorAnterior: rotuloDoPerfil(anterior),
        valorNovo: rotuloDoPerfil(perfil),
        detalhe: { pessoa: vinculo.nome, email: vinculo.email },
      },
      agora,
    );
    return true;
  });

  if (feito === 'ultimo_administrador') return recusa('ultimo_administrador');
  // `false` aqui é corrida: outra requisição trocou o papel entre a leitura e o
  // UPDATE. A resposta manda recarregar, em vez de afirmar o que não fez.
  if (!feito) return recusa('sem_vinculo');

  return { ok: true, pessoa: String(vinculo.nome), mudou: true, perfil: rotuloDoPerfil(perfil) };
}

/**
 * Bloqueia o acesso de alguém (seção 5.3, "ativar/bloquear usuários").
 *
 * Bloquear **derruba as sessões abertas** na mesma transação. Bloqueio que
 * deixa a sessão viva não é bloqueio: a pessoa continuaria dentro até a sessão
 * expirar sozinha, que é exatamente a janela que importa quando alguém sai da
 * empresa de mau jeito.
 *
 * A coluna é de `users`, e não do vínculo: é a conta que deixa de entrar. Como
 * a empresa só alcança usuário que tem vínculo ativo com ela — e o vínculo vem
 * pelo recorte do repositório —, não há caminho daqui para a conta de outra
 * empresa.
 */
export function bloquearMembro(
  db: Banco,
  ctx: Contexto,
  vinculoId: string,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoMembro {
  exigirLeitura(ctx);
  if (!podeGerenciarUsuarios(ctx)) return recusa('sem_permissao');

  const vinculo = vinculoDaEmpresa(db, ctx, vinculoId);
  if (!vinculo) return recusa('sem_vinculo');
  if (String(vinculo.user_id) === ctx.userId) return recusa('eu_mesmo');
  if (vinculo.bloqueado_em !== null || Number(vinculo.ativo) !== 1) {
    return { ok: true, pessoa: String(vinculo.nome), mudou: false };
  }
  // A empresa não pode ficar sem administrador. Não basta a trava de si mesmo:
  // com dois administradores, cada um bloqueando o outro ao mesmo tempo, as
  // duas conferências passavam e ninguém mais entrava para desbloquear —
  // `lerSessao` recusa conta bloqueada, e só a equipe Flex desfaria. Por isso
  // a conferência vale também aqui, e é relida **dentro** da transação
  // (`LEITURA_DENTRO_DA_TRANSACAO`, D-212 e D-264).
  if (
    String(vinculo.perfil) === 'CLIENTE_ADMIN' &&
    outrosAdministradoresAtivos(db, ctx, vinculoId) === 0
  ) {
    return recusa('ultimo_administrador');
  }

  const orgId = orgIdObrigatorio(ctx);
  const iso = agora.toISOString();
  const motivo = 'Bloqueado por quem administra a conta da empresa.';

  const sessoes = db.transacao(() => {
    if (
      String(vinculo.perfil) === 'CLIENTE_ADMIN' &&
      outrosAdministradoresAtivos(db, ctx, vinculoId) === 0
    ) {
      return 'ultimo_administrador' as const;
    }

    const alteradas = db.run(
      `UPDATE users
          SET ativo = 0, bloqueado_em = ?, motivo_bloqueio = ?, atualizado_em = ?
        WHERE id = ? AND bloqueado_em IS NULL`,
      [iso, motivo, iso, vinculo.user_id],
    ).alteradas;
    if (alteradas === 0) return null;

    const caidas = revogarSessoesDoUsuario(db, String(vinculo.user_id), 'usuario_bloqueado', agora);

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_USUARIO.bloqueado,
        entidade: 'users',
        entidadeId: String(vinculo.user_id),
        campo: 'acesso',
        valorAnterior: 'ativo',
        valorNovo: 'bloqueado',
        detalhe: {
          pessoa: vinculo.nome,
          email: vinculo.email,
          vinculoId,
          sessoesEncerradas: caidas,
        },
      },
      agora,
    );
    return caidas;
  });

  if (sessoes === 'ultimo_administrador') return recusa('ultimo_administrador');
  if (sessoes === null) return { ok: true, pessoa: String(vinculo.nome), mudou: false };
  return { ok: true, pessoa: String(vinculo.nome), mudou: true, sessoes };
}

/** Reativa quem estava bloqueado. A senha dela continua sendo a mesma. */
export function reativarMembro(
  db: Banco,
  ctx: Contexto,
  vinculoId: string,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoMembro {
  exigirLeitura(ctx);
  if (!podeGerenciarUsuarios(ctx)) return recusa('sem_permissao');

  const vinculo = vinculoDaEmpresa(db, ctx, vinculoId);
  if (!vinculo) return recusa('sem_vinculo');
  if (vinculo.bloqueado_em === null && Number(vinculo.ativo) === 1) {
    return { ok: true, pessoa: String(vinculo.nome), mudou: false };
  }

  const orgId = orgIdObrigatorio(ctx);
  const iso = agora.toISOString();

  const feito = db.transacao(() => {
    const alteradas = db.run(
      // A condição não é enfeite: ela é a trava otimista que faz duas
      // reativações simultâneas gravarem um evento só — e é o que torna
      // alcançável o ramo de "nada mudou" logo abaixo. A linha pode estar
      // inativa sem `bloqueado_em` (conta nunca ativada), e por isso o OR.
      `UPDATE users
          SET ativo = 1, bloqueado_em = NULL, motivo_bloqueio = NULL, atualizado_em = ?
        WHERE id = ? AND (bloqueado_em IS NOT NULL OR ativo = 0)`,
      [iso, vinculo.user_id],
    ).alteradas;
    if (alteradas === 0) return false;

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_USUARIO.reativado,
        entidade: 'users',
        entidadeId: String(vinculo.user_id),
        campo: 'acesso',
        valorAnterior: 'bloqueado',
        valorNovo: 'ativo',
        detalhe: { pessoa: vinculo.nome, email: vinculo.email, vinculoId },
      },
      agora,
    );
    return true;
  });

  // Corrida: outra requisição reativou entre a leitura e o UPDATE. Nada mudou
  // por esta requisição, e é isso que a resposta diz.
  if (!feito) return { ok: true, pessoa: String(vinculo.nome), mudou: false };
  return { ok: true, pessoa: String(vinculo.nome), mudou: true };
}

/**
 * Encerra as sessões abertas de alguém (seção 5.3, "revogar sessões").
 *
 * Vale para si também, e aí a sessão **de onde o pedido saiu** é poupada: o
 * caso real é "deixei a conta aberta em outro computador", e derrubar a sessão
 * atual junto jogaria a pessoa para a tela de login sem ela saber se o pedido
 * funcionou. As sessões poupadas são só as desta requisição.
 */
export function encerrarSessoesDoMembro(
  db: Banco,
  ctx: Contexto,
  vinculoId: string,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoMembro {
  exigirLeitura(ctx);
  if (!podeGerenciarUsuarios(ctx)) return recusa('sem_permissao');

  const vinculo = vinculoDaEmpresa(db, ctx, vinculoId);
  if (!vinculo) return recusa('sem_vinculo');

  const souEu = String(vinculo.user_id) === ctx.userId;
  const orgId = orgIdObrigatorio(ctx);

  const caidas = db.transacao(() => {
    const total = revogarSessoesDoUsuario(
      db,
      String(vinculo.user_id),
      souEu ? 'encerrada_pela_propria_pessoa' : 'encerrada_pela_empresa',
      agora,
      souEu ? ctx.sessaoId : undefined,
    );

    // Evento mesmo com zero sessões derrubadas: o pedido de encerrar o acesso
    // de alguém é o fato auditável, e não o número que ele alcançou.
    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_USUARIO.sessoesEncerradas,
        entidade: 'sessions',
        entidadeId: String(vinculo.user_id),
        detalhe: {
          pessoa: vinculo.nome,
          email: vinculo.email,
          vinculoId,
          sessoesEncerradas: total,
          propriaConta: souEu,
        },
      },
      agora,
    );
    return total;
  });

  return { ok: true, pessoa: String(vinculo.nome), mudou: caidas > 0, sessoes: caidas };
}

// ---------------------------------------------------------------------------
// Aceite do convite — superfície pública, sem sessão
// ---------------------------------------------------------------------------

export type MotivoConviteInvalido =
  | 'desconhecido'
  | 'expirado'
  | 'aceito'
  | 'cancelado'
  | 'email_em_uso';

/**
 * Motivo da recusa, em frase que completa o título "Este convite não vale
 * mais". Nenhuma delas revela se a empresa existe nem quem convidou: a tela de
 * aceite é aberta, e link quebrado não deve virar consulta de base.
 */
export const MENSAGEM_CONVITE_INVALIDO: Record<MotivoConviteInvalido, string> = {
  desconhecido: 'Ele pode ter sido copiado pela metade, ou já ter perdido a validade.',
  expirado: 'Ele passou do prazo: cada convite vale por tempo limitado.',
  aceito: 'Ele já foi usado uma vez, que é o limite de cada convite.',
  cancelado: 'Quem administra a conta da empresa cancelou este convite, ou enviou outro no lugar.',
  email_em_uso:
    'O endereço deste convite já tem conta na plataforma. Entre pela Central com a senha que você já usa.',
};

export type LeituraConvite =
  | {
      ok: true;
      email: string;
      nome: string;
      empresa: string;
      perfil: string;
      rotuloPerfil: string;
    }
  | { ok: false; motivo: MotivoConviteInvalido };

/**
 * Lê um convite pelo token do link.
 *
 * Função sem `Contexto` de propósito: quem abre esta tela ainda não tem sessão,
 * e a autorização **é** o token — 32 bytes aleatórios de que o banco guarda só
 * o sha256. Por isso ela devolve apenas o que a tela precisa mostrar (nome,
 * e-mail, empresa e perfil) e nunca lista nem atravessa convite.
 */
export function lerConvitePorToken(
  db: Banco,
  token: string,
  agora: Date = new Date(),
): LeituraConvite {
  if (typeof token !== 'string' || token.trim() === '') return { ok: false, motivo: 'desconhecido' };

  const convite = db.one<{
    email: string;
    nome: string;
    perfil: string;
    razao_social: string;
    expira_em: string;
    aceito_em: string | null;
    cancelado_em: string | null;
  }>(
    `SELECT c.email, c.nome, c.expira_em, c.aceito_em, c.cancelado_em,
            r.chave AS perfil, o.razao_social
       FROM convites_usuario c
       JOIN roles r ON r.id = c.role_id
       JOIN organizations o ON o.id = c.organization_id
      WHERE c.token_hash = ?`,
    [hashToken(token)],
  );

  if (!convite) return { ok: false, motivo: 'desconhecido' };
  if (convite.cancelado_em !== null) return { ok: false, motivo: 'cancelado' };
  if (convite.aceito_em !== null) return { ok: false, motivo: 'aceito' };
  if (String(convite.expira_em) <= agora.toISOString()) return { ok: false, motivo: 'expirado' };

  const jaTemConta = db.one<{ id: string }>(
    'SELECT id FROM users WHERE lower(email) = ? AND excluido_em IS NULL',
    [String(convite.email).toLowerCase()],
  );
  if (jaTemConta) return { ok: false, motivo: 'email_em_uso' };

  return {
    ok: true,
    email: String(convite.email),
    nome: String(convite.nome),
    empresa: String(convite.razao_social),
    perfil: String(convite.perfil),
    rotuloPerfil: rotuloDoPerfil(String(convite.perfil)),
  };
}

export type EntradaAceite = {
  token: string;
  nome: string;
  senha: string;
  confirmacao: string;
  ip?: string | null;
  userAgent?: string | null;
};

export type ResultadoAceite =
  | { ok: true; email: string; empresa: string }
  | {
      ok: false;
      /** Link quebrado: a tela troca de assunto em vez de pedir de novo. */
      linkInvalido?: MotivoConviteInvalido;
      erro?: string;
      campos?: Record<string, string>;
      problemas?: string[];
    };

/**
 * Aceita o convite: cria a conta, o vínculo e a trilha, numa transação só.
 *
 * O `UPDATE` que marca o convite como aceito tem `aceito_em IS NULL` no `WHERE`
 * e é a **primeira** escrita da transação: é ele que faz o uso único valer
 * contra dois cliques simultâneos no mesmo link. Zero linhas alteradas aborta
 * tudo — sem conta órfã e sem vínculo duplicado.
 *
 * A conta nasce com o e-mail **já confirmado**: a posse do endereço está provada
 * pelo próprio link, que só chegou lá. Exigir uma segunda confirmação do mesmo
 * endereço pediria à pessoa que provasse duas vezes a mesma coisa.
 */
export function aceitarConvite(
  db: Banco,
  entrada: EntradaAceite,
  agora: Date = new Date(),
): ResultadoAceite {
  const leitura = lerConvitePorToken(db, entrada.token, agora);
  if (!leitura.ok) return { ok: false, linkInvalido: leitura.motivo };

  const campos: Record<string, string> = {};
  const nome = limpar(entrada.nome);
  if (nome === '') campos.nome = 'Informe o seu nome.';
  else if (nome.length > LIMITE_CONVITE.nome) {
    campos.nome = `Use até ${LIMITE_CONVITE.nome} caracteres.`;
  }

  const problemas = validarForcaSenha(entrada.senha);
  if (problemas.length > 0) campos.senha = 'A senha ainda não atende aos requisitos.';
  if (entrada.senha !== entrada.confirmacao) {
    campos.confirmacao = 'As duas senhas não são iguais.';
  }

  if (Object.keys(campos).length > 0) {
    return {
      ok: false,
      campos,
      problemas: problemas.length > 0 ? problemas : undefined,
    };
  }

  const senhaHash = gerarHashSenha(entrada.senha);
  const iso = agora.toISOString();
  const userId = novoId('usr');
  const tokenHash = hashToken(entrada.token);

  const feito = db.transacao(() => {
    const convite = db.one<{
      id: string;
      organization_id: string;
      email: string;
      role_id: string;
      convidado_por_user_id: string | null;
    }>(
      `SELECT id, organization_id, email, role_id, convidado_por_user_id
         FROM convites_usuario
        WHERE token_hash = ? AND aceito_em IS NULL AND cancelado_em IS NULL AND expira_em > ?`,
      [tokenHash, iso],
    );
    if (!convite) return null;

    const alteradas = db.run(
      // Só `aceito_em` aqui: `aceito_user_id` referencia `users`, e a conta
      // ainda não existe neste ponto. Marcar o aceite **antes** de criar a
      // conta é o que faz o uso único valer; o vínculo com a conta criada
      // entra logo abaixo, na mesma transação.
      `UPDATE convites_usuario SET aceito_em = ?
        WHERE id = ? AND aceito_em IS NULL AND cancelado_em IS NULL`,
      [iso, convite.id],
    ).alteradas;
    if (alteradas === 0) return null;

    db.run(
      `INSERT INTO users
         (id, escopo, nome, email, senha_hash, email_confirmado_em, criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, ?, ?, ?, ?)`,
      [userId, nome, String(convite.email), senhaHash, iso, iso, iso],
    );

    db.run(
      `INSERT INTO memberships
         (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
      [novoId('mem'), userId, String(convite.organization_id), String(convite.role_id), iso, iso],
    );

    // Fecha a ligação convite → conta criada, agora que a conta existe.
    db.run('UPDATE convites_usuario SET aceito_user_id = ? WHERE id = ?', [userId, convite.id]);

    // O ator é a própria pessoa convidada: foi ela quem criou a conta. Quem
    // convidou está no evento `convidado`, e o detalhe liga os dois pelo id.
    registrarEvento(
      db,
      {
        ator: { tipo: 'USUARIO', userId, email: String(convite.email), nome },
        origem: { area: 'CENTRAL', ip: entrada.ip ?? null, userAgent: entrada.userAgent ?? null },
        organizationId: String(convite.organization_id),
        acao: ACAO_USUARIO.conviteAceito,
        entidade: ENTIDADE_CONVITE,
        entidadeId: String(convite.id),
        detalhe: {
          pessoa: nome,
          email: String(convite.email),
          userId,
          convidadoPor: convite.convidado_por_user_id,
        },
      },
      agora,
    );

    return { email: String(convite.email) };
  });

  // Nulo aqui é corrida ou cancelamento entre a leitura e a transação: outra
  // requisição usou o mesmo link, ou a empresa o cancelou no intervalo.
  if (!feito) return { ok: false, linkInvalido: 'aceito' };

  return { ok: true, email: feito.email, empresa: leitura.empresa };
}
