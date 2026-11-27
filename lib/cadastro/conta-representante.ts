/**
 * Criação da conta do representante e abertura do cadastro (seções 4.2 e 4.3).
 *
 * Decisão D-047: o primeiro passo cria, numa só transação, quatro coisas —
 * usuário (escopo `CLIENTE`), organização em `PROSPECT`, vínculo
 * `CLIENTE_ADMIN` e lead em `RASCUNHO` — mais a evidência do consentimento. Ou
 * tudo entra, ou nada entra: conta sem organização não consegue nem abrir
 * sessão (`criarSessao` recusa), e organização sem lead é tenant órfão.
 *
 * O que este módulo **não** faz, de propósito:
 *
 *  * não cria cliente ativo nem concede acesso ao sistema de leilões. A
 *    organização nasce `PROSPECT` e a promoção é ato comercial (seção 2);
 *  * não confirma o e-mail. A posse do endereço é a tarefa 2.5; aqui o usuário
 *    nasce com `email_confirmado_em` nulo;
 *  * não abre sessão. Quem decide isso é a Server Action, depois da
 *    confirmação, com a política de login que já existe.
 *
 * Toda a validação é de servidor. O que a tela faz é repetir a mesma regra para
 * dar resposta rápida, nunca substituí-la.
 */
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import {
  analisarCnpj,
  apenasDigitos,
  normalizarTelefone,
  telefoneValido,
} from '../dominio/documentos-br.ts';
import { gerarHashSenha, validarForcaSenha } from '../auth/password.ts';
import { eEnderecoPlausivel } from '../integracoes/email/porta.ts';
import { documentoLegal, type DocumentoLegal } from '../dominio/legal.ts';
import { registrarEvento, type Origem } from '../auditoria.ts';
import { STATUS_ORGANIZACAO_AO_GANHAR } from '../dominio/lead-status.ts';

/** Cargos da seção 4.2. `OUTRO` existe porque a lista da especificação é exemplo. */
export const CARGOS_REPRESENTANTE = [
  'REPRESENTANTE_LEGAL',
  'SOCIO',
  'DIRETOR',
  'ADMINISTRADOR',
  'RESPONSAVEL_OPERACIONAL',
  'OUTRO',
] as const;

export type CargoRepresentante = (typeof CARGOS_REPRESENTANTE)[number];

export const ROTULO_CARGO: Record<CargoRepresentante, string> = {
  REPRESENTANTE_LEGAL: 'Representante legal',
  SOCIO: 'Sócio',
  DIRETOR: 'Diretor',
  ADMINISTRADOR: 'Administrador',
  RESPONSAVEL_OPERACIONAL: 'Responsável operacional',
  OUTRO: 'Outro',
};

export function eCargoRepresentante(valor: unknown): valor is CargoRepresentante {
  return typeof valor === 'string' && (CARGOS_REPRESENTANTE as readonly string[]).includes(valor);
}

/** O aviso cujo consentimento o cadastro registra (seção 4.2). */
export const DOCUMENTO_DO_CADASTRO: DocumentoLegal = 'AVISO_CADASTRO';

export type EntradaConta = {
  nome: string;
  email: string;
  telefone: string;
  cargo: string;
  cargoOutro?: string;
  senha: string;
  /** Razão social e CNPJ entram já no primeiro passo (D-047). */
  razaoSocial: string;
  cnpj: string;
  /** A pessoa marcou a caixa de ciência do aviso de privacidade? */
  aceitouAviso: boolean;
  /** Versão exibida na tela. Divergente do catálogo, o cadastro é recusado. */
  versaoAviso: string;
};

/** Campo -> mensagem. Um erro por campo basta para a tela. */
export type ErrosConta = Record<string, string>;

export type ResultadoConta =
  | {
      ok: true;
      userId: string;
      organizationId: string;
      leadId: string;
      consentimentoId: string;
    }
  | { ok: false; erros: ErrosConta };

const LIMITE = {
  nome: 120,
  email: 254,
  cargoOutro: 80,
  razaoSocial: 200,
} as const;

function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

/**
 * Valida a entrada do primeiro passo. Pura: não toca o banco.
 *
 * Devolve também os valores normalizados, para que a gravação use exatamente o
 * que foi validado — revalidar depois da normalização é como se esquece de
 * normalizar um campo.
 */
export function validarEntradaConta(entrada: EntradaConta): {
  erros: ErrosConta;
  valores: {
    nome: string;
    email: string;
    telefone: string;
    cargo: CargoRepresentante;
    cargoTexto: string;
    razaoSocial: string;
    cnpj: string;
  };
} {
  const erros: ErrosConta = {};

  const nome = limpar(entrada.nome);
  if (nome === '') erros.nome = 'Informe seu nome completo.';
  else if (nome.length > LIMITE.nome) erros.nome = `Use até ${LIMITE.nome} caracteres.`;
  else if (!nome.includes(' ')) erros.nome = 'Informe o nome e o sobrenome.';

  const email = limpar(entrada.email).toLowerCase();
  if (email === '') erros.email = 'Informe seu e-mail corporativo.';
  else if (email.length > LIMITE.email) erros.email = 'E-mail longo demais.';
  else if (!eEnderecoPlausivel(email)) erros.email = 'Esse e-mail não parece válido.';

  const telefone = normalizarTelefone(entrada.telefone);
  if (apenasDigitos(entrada.telefone) === '') {
    erros.telefone = 'Informe um telefone com DDD.';
  } else if (!telefoneValido(entrada.telefone)) {
    erros.telefone = 'Confira o telefone: use DDD e número, como (41) 99999-8888.';
  }

  const cargo = eCargoRepresentante(entrada.cargo) ? entrada.cargo : null;
  if (!cargo) erros.cargo = 'Escolha sua função na empresa.';
  const cargoOutro = limpar(entrada.cargoOutro);
  if (cargo === 'OUTRO') {
    if (cargoOutro === '') erros.cargoOutro = 'Descreva sua função.';
    else if (cargoOutro.length > LIMITE.cargoOutro) {
      erros.cargoOutro = `Use até ${LIMITE.cargoOutro} caracteres.`;
    }
  }

  const problemasSenha = validarForcaSenha(entrada.senha ?? '');
  if (problemasSenha.length > 0) erros.senha = problemasSenha[0] as string;

  const razaoSocial = limpar(entrada.razaoSocial);
  if (razaoSocial === '') erros.razaoSocial = 'Informe a razão social da empresa.';
  else if (razaoSocial.length > LIMITE.razaoSocial) {
    erros.razaoSocial = `Use até ${LIMITE.razaoSocial} caracteres.`;
  }

  const cnpjAnalise = analisarCnpj(entrada.cnpj);
  if (!cnpjAnalise.ok) erros.cnpj = cnpjAnalise.mensagem;

  if (!entrada.aceitouAviso) {
    erros.aceitouAviso = 'Para continuar, confirme que leu o aviso de privacidade.';
  } else if (entrada.versaoAviso !== documentoLegal(DOCUMENTO_DO_CADASTRO).versao) {
    // A página foi aberta antes de o texto mudar. Gravar o consentimento com a
    // versão nova seria registrar aceite de um texto que ninguém leu.
    erros.aceitouAviso =
      'O aviso de privacidade foi atualizado enquanto você preenchia. Recarregue a página e leia a nova versão.';
  }

  return {
    erros,
    valores: {
      nome,
      email,
      telefone,
      cargo: cargo ?? 'OUTRO',
      cargoTexto: cargo === 'OUTRO' ? cargoOutro : cargo ? ROTULO_CARGO[cargo] : '',
      razaoSocial,
      cnpj: cnpjAnalise.ok ? cnpjAnalise.valor : '',
    },
  };
}

/** Papel do representante na própria empresa: administrador da conta. */
const PAPEL_REPRESENTANTE = 'rol_cli_admin';

export const ACAO_CADASTRO = {
  contaCriada: 'cadastro.conta.criada',
  leadAberto: 'cadastro.lead.aberto',
  consentimento: 'cadastro.consentimento.registrado',
  emailEmUso: 'cadastro.conta.email_em_uso',
  cnpjEmUso: 'cadastro.conta.cnpj_em_uso',
} as const;

export type ContextoCriacao = {
  origem: Origem;
  agora?: Date;
};

/**
 * Cria a conta do representante e abre o cadastro.
 *
 * Erros de unicidade não dizem "esse e-mail já existe" para quem não está
 * autenticado — isso é enumeração de base de clientes. O campo recebe uma
 * mensagem que serve aos dois casos e aponta para o login e a recuperação de
 * senha, e a tentativa fica na auditoria para a equipe ver.
 */
export function criarContaRepresentante(
  db: Banco,
  entrada: EntradaConta,
  ctx: ContextoCriacao,
): ResultadoConta {
  const { erros, valores } = validarEntradaConta(entrada);
  if (Object.keys(erros).length > 0) return { ok: false, erros };

  const agora = ctx.agora ?? new Date();
  const iso = agora.toISOString();

  // Uma transação só, aberta antes das conferências de unicidade (D-212,
  // D-273). Lidas antes do `BEGIN`, dois cadastros simultâneos com o mesmo
  // e-mail (ou o mesmo CNPJ) passavam os dois: o índice único impedia a linha
  // duplicada, mas o perdedor estourava erro cru em vez de devolver a
  // mensagem que aponta login e recuperação de senha, e a tentativa não
  // entrava na trilha — justo o registro que a equipe lê. O hash de senha
  // fica fora da transação, por ser caro e puro.
  const senhaHash = gerarHashSenha(entrada.senha);

  const recusa = (erros: ErrosConta): ResultadoConta => ({ ok: false, erros });

  return db.transacao<ResultadoConta>(() => {
    const emailEmUso = db.one<{ id: string }>(
      'SELECT id FROM users WHERE email = ? AND excluido_em IS NULL',
      [valores.email],
    );
    if (emailEmUso) {
      registrarEvento(
        db,
        {
          ator: { tipo: 'ANONIMO', email: valores.email },
          origem: ctx.origem,
          acao: ACAO_CADASTRO.emailEmUso,
          entidade: 'users',
          entidadeId: emailEmUso.id,
          detalhe: { motivo: 'e-mail já cadastrado' },
        },
        agora,
      );
      return recusa({
        email:
          'Não foi possível criar a conta com esse e-mail. Se você já tem conta, entre pela Central; ' +
          'se esqueceu a senha, use "Esqueci minha senha".',
      });
    }

    const cnpjEmUso = db.one<{ id: string }>(
      'SELECT id FROM organizations WHERE cnpj = ? AND excluido_em IS NULL',
      [valores.cnpj],
    );
    if (cnpjEmUso) {
      registrarEvento(
        db,
        {
          ator: { tipo: 'ANONIMO', email: valores.email },
          origem: ctx.origem,
          organizationId: cnpjEmUso.id,
          acao: ACAO_CADASTRO.cnpjEmUso,
          entidade: 'organizations',
          entidadeId: cnpjEmUso.id,
          detalhe: { motivo: 'CNPJ já cadastrado' },
        },
        agora,
      );
      return recusa({
        cnpj:
          'Esse CNPJ já tem cadastro na FlexAuction. Peça acesso a quem administra a conta da sua ' +
          'empresa, ou fale com a nossa equipe pelo contato do site.',
      });
    }

    const userId = novoId('usr');
    const orgId = novoId('org');
    const leadId = novoId('led');
    const consentimentoId = novoId('cns');
    const versao = documentoLegal(DOCUMENTO_DO_CADASTRO).versao;
    const ator = { tipo: 'USUARIO' as const, userId, email: valores.email, nome: valores.nome };

    // Os três eventos entram na mesma transação das seis escritas (seção 8): a
    // conta, o lead e o consentimento não podem existir sem o registro de quem
    // os criou, quando e de onde.
    db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      // PROSPECT: cadastro não é contratação. A mesma constante que o módulo de
      // status usa ao ganhar o lead, para não haver dois "estado inicial".
      //
      // `status_em` é gravado desde o nascimento (achado 6 da revisão da 3.8):
      // a migração 011 preencheu as organizações que já existiam, e deixar as
      // novas nulas criaria dois regimes na mesma coluna — além de dar ao
      // gatilho de 012 um ponto de partida nulo para comparar.
      [orgId, valores.razaoSocial, valores.cnpj, STATUS_ORGANIZACAO_AO_GANHAR, iso, iso, iso],
    );

    db.run(
      `INSERT INTO users
         (id, escopo, nome, email, senha_hash, telefone, cargo, criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, ?, ?, ?, ?, ?)`,
      [userId, valores.nome, valores.email, senhaHash, valores.telefone, valores.cargoTexto, iso, iso],
    );

    db.run(
      `INSERT INTO memberships
         (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [novoId('mem'), userId, orgId, PAPEL_REPRESENTANTE, iso, iso],
    );

    db.run(
      `INSERT INTO leads
         (id, organization_id, status, status_em, representante_user_id,
          razao_social, cnpj, criado_em, atualizado_em)
       VALUES (?, ?, 'RASCUNHO', ?, ?, ?, ?, ?, ?)`,
      [leadId, orgId, iso, userId, valores.razaoSocial, valores.cnpj, iso, iso],
    );

    db.run(
      `INSERT INTO cadastro_rascunhos
         (id, organization_id, lead_id, atualizado_por_user_id, etapa_atual, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'empresa', ?, ?)`,
      [novoId('rsc'), orgId, leadId, userId, iso, iso],
    );

    db.run(
      `INSERT INTO consentimentos
         (id, organization_id, user_id, email, documento, versao, aceito_em,
          origem_ip, origem_user_agent, origem_area, lead_id, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLICO', ?, ?)`,
      [
        consentimentoId,
        orgId,
        userId,
        valores.email,
        DOCUMENTO_DO_CADASTRO,
        versao,
        iso,
        ctx.origem.ip ?? null,
        ctx.origem.userAgent ?? null,
        leadId,
        iso,
      ],
    );

    registrarEvento(
      db,
      {
        ator,
        origem: ctx.origem,
        organizationId: orgId,
        acao: ACAO_CADASTRO.contaCriada,
        entidade: 'users',
        entidadeId: userId,
        // Sem senha e sem hash no detalhe. O que importa à trilha é quem, quando
        // e de onde — e o CPF não é coletado neste passo.
        detalhe: { cargo: valores.cargoTexto, organizationId: orgId },
      },
      agora,
    );

    registrarEvento(
      db,
      {
        ator,
        origem: ctx.origem,
        organizationId: orgId,
        acao: ACAO_CADASTRO.leadAberto,
        entidade: 'leads',
        entidadeId: leadId,
        campo: 'status',
        valorAnterior: null,
        valorNovo: 'RASCUNHO',
        detalhe: { razaoSocial: valores.razaoSocial },
      },
      agora,
    );

    registrarEvento(
      db,
      {
        ator,
        origem: ctx.origem,
        organizationId: orgId,
        acao: ACAO_CADASTRO.consentimento,
        entidade: 'consentimentos',
        entidadeId: consentimentoId,
        detalhe: {
          documento: DOCUMENTO_DO_CADASTRO,
          versao,
          rascunhoJuridico: documentoLegal(DOCUMENTO_DO_CADASTRO).rascunho,
        },
      },
      agora,
    );

    return { ok: true, userId, organizationId: orgId, leadId, consentimentoId };
  });
}
