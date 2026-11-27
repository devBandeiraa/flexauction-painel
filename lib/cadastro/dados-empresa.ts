/**
 * Dados da empresa interessada (seção 4.3).
 *
 * É o segundo passo do cadastro público: o primeiro criou conta, organização em
 * `PROSPECT` e lead em `RASCUNHO` (D-047), com razão social e CNPJ. Aqui entra o
 * resto da tabela da seção 4.3 — identificação, endereço, contato institucional,
 * representante legal e os contatos financeiro e técnico.
 *
 * Três regras guiam o módulo:
 *
 *  1. **a validação é do servidor.** A tela repete parte das regras para
 *     responder rápido, nunca para substituir esta função. Tudo o que grava
 *     passa por `validarDadosEmpresa`;
 *  2. **o tenant vem da sessão.** Toda leitura e toda escrita passam pelo
 *     repositório com o `Contexto`, que é quem conhece a organização — nenhum
 *     id de lead vindo da requisição escolhe o que será gravado;
 *  3. **só se edita cadastro não enviado.** Depois do envio, mudar dado é ato
 *     da Central com trilha própria (seção 5.2) e pode exigir aprovação; o
 *     formulário público não é a porta para isso.
 *
 * O CNPJ **não** é editável aqui, e isso é decisão, não esquecimento (D-049): ele
 * identifica o tenant, foi conferido contra a base no passo 1 e trocá-lo
 * significaria mover o cadastro para outra empresa. Correção de CNPJ é caso de
 * atendimento.
 */
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { repositorio } from '../db/repositorio.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
  analisarCpf,
  apenasDigitos,
  cepValido,
  normalizarTelefone,
  telefoneValido,
  ufValida,
  UFS,
} from '../dominio/documentos-br.ts';
import { eEnderecoPlausivel } from '../integracoes/email/porta.ts';
import { registrarAlteracao, registrarEvento, type Origem, type Ator } from '../auditoria.ts';
import { eStatusLead, type StatusLead } from '../dominio/lead-status.ts';
import { exigirLeituraDeCadastro, podeEditarCadastro } from './guardas.ts';
import { LIMITE_EMPRESA } from './limites.ts';

export { UFS };

export const ACAO_EMPRESA = {
  salvo: 'cadastro.empresa.salvo',
  contatoSalvo: 'cadastro.contato.salvo',
  contatoRemovido: 'cadastro.contato.removido',
  recusado: 'cadastro.empresa.recusado',
} as const;

/** Contatos por função que este passo coleta (seção 4.3, duas últimas linhas). */
export const TIPOS_CONTATO_CADASTRO = ['FINANCEIRO', 'TECNICO'] as const;
export type TipoContatoCadastro = (typeof TIPOS_CONTATO_CADASTRO)[number];

export const ROTULO_CONTATO: Record<TipoContatoCadastro, string> = {
  FINANCEIRO: 'Contato financeiro',
  TECNICO: 'Contato técnico ou operacional',
};

/** Entrada do formulário. Tudo texto, porque é o que um `<form>` entrega. */
export type EntradaEmpresa = {
  razaoSocial: string;
  nomeFantasia?: string;
  inscricaoEstadual?: string;
  inscricaoMunicipal?: string;
  cep: string;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  cidade: string;
  uf: string;
  site?: string;
  emailGeral: string;
  telefoneGeral: string;
  representanteNome: string;
  representanteCpf?: string;
  representanteCargo: string;
  representantePoderes?: string;
  financeiroNome?: string;
  financeiroEmail?: string;
  financeiroTelefone?: string;
  tecnicoNome?: string;
  tecnicoEmail?: string;
  tecnicoTelefone?: string;
};

export type ErrosEmpresa = Record<string, string>;

/** Valores já normalizados, prontos para gravar. */
export type ValoresEmpresa = {
  razao_social: string;
  nome_fantasia: string | null;
  inscricao_estadual: string | null;
  inscricao_municipal: string | null;
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string | null;
  bairro: string;
  cidade: string;
  uf: string;
  site: string | null;
  email_geral: string;
  telefone_geral: string;
  representante_nome: string;
  representante_cpf: string | null;
  representante_cargo: string;
  representante_poderes: string | null;
};

export type ContatoEmpresa = {
  tipo: TipoContatoCadastro;
  nome: string;
  email: string | null;
  telefone: string | null;
};

// Os limites moram em `limites.ts`, que não tem import nenhum: o campo da tela
// precisa do mesmo número, e componente de cliente não pode alcançar este
// módulo, que lê o banco. Reexportados para quem já os importava daqui.
export { LIMITE_EMPRESA };

function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

/** Texto de parágrafo: preserva quebra de linha, corta espaço de sobra. */
function limparTexto(valor: unknown): string {
  return typeof valor === 'string'
    ? valor.replace(/[ \t]+/g, ' ').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    : '';
}

function vazioOuNulo(valor: string): string | null {
  return valor === '' ? null : valor;
}

/**
 * Normaliza o site.
 *
 * Quem digita "flexauction.com.br" espera um link que funcione, então o esquema
 * entra quando falta. E só `http`/`https` passam: `javascript:` num campo que a
 * equipe comercial vai clicar na ficha do cliente é XSS entregue pelo próprio
 * interessado.
 */
export function normalizarSite(valor: string | null | undefined): string | null {
  const bruto = limpar(valor);
  if (bruto === '') return null;
  if (/\s/.test(bruto)) return null;
  const comEsquema = /^[a-z][a-z0-9+.-]*:\/\//i.test(bruto) ? bruto : `https://${bruto}`;
  let url: URL;
  try {
    url = new URL(comEsquema);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // Precisa de um ponto no host e nada de credencial embutida.
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)) return null;
  if (url.username !== '' || url.password !== '') return null;
  return url.toString().replace(/\/$/, '');
}

type GrupoContato = {
  tipo: TipoContatoCadastro;
  prefixo: string;
  nome: string;
  email: string;
  telefone: string;
};

function grupos(entrada: EntradaEmpresa): GrupoContato[] {
  return [
    {
      tipo: 'FINANCEIRO',
      prefixo: 'financeiro',
      nome: limpar(entrada.financeiroNome),
      email: limpar(entrada.financeiroEmail).toLowerCase(),
      telefone: limpar(entrada.financeiroTelefone),
    },
    {
      tipo: 'TECNICO',
      prefixo: 'tecnico',
      nome: limpar(entrada.tecnicoNome),
      email: limpar(entrada.tecnicoEmail).toLowerCase(),
      telefone: limpar(entrada.tecnicoTelefone),
    },
  ];
}

/**
 * Valida a entrada do passo da empresa. Pura: não toca o banco.
 *
 * Devolve os valores normalizados junto com os erros, para que a gravação use
 * exatamente o que foi validado.
 */
export function validarDadosEmpresa(entrada: EntradaEmpresa): {
  erros: ErrosEmpresa;
  valores: ValoresEmpresa;
  contatos: ContatoEmpresa[];
} {
  const erros: ErrosEmpresa = {};

  const obrigatorio = (campo: string, valor: string, mensagem: string, limite?: number) => {
    if (valor === '') erros[campo] = mensagem;
    else if (limite !== undefined && valor.length > limite) {
      erros[campo] = `Use até ${limite} caracteres.`;
    }
  };
  const opcional = (campo: string, valor: string, limite: number) => {
    if (valor !== '' && valor.length > limite) erros[campo] = `Use até ${limite} caracteres.`;
  };

  const razaoSocial = limpar(entrada.razaoSocial);
  obrigatorio('razaoSocial', razaoSocial, 'Informe a razão social.', LIMITE_EMPRESA.razaoSocial);

  const nomeFantasia = limpar(entrada.nomeFantasia);
  opcional('nomeFantasia', nomeFantasia, LIMITE_EMPRESA.nomeFantasia);

  const inscricaoEstadual = limpar(entrada.inscricaoEstadual);
  opcional('inscricaoEstadual', inscricaoEstadual, LIMITE_EMPRESA.inscricao);
  const inscricaoMunicipal = limpar(entrada.inscricaoMunicipal);
  opcional('inscricaoMunicipal', inscricaoMunicipal, LIMITE_EMPRESA.inscricao);

  const cep = apenasDigitos(entrada.cep);
  if (cep === '') erros.cep = 'Informe o CEP.';
  else if (!cepValido(cep)) erros.cep = 'Confira o CEP: são oito dígitos, como 80010-010.';

  const logradouro = limpar(entrada.logradouro);
  obrigatorio('logradouro', logradouro, 'Informe o logradouro.', LIMITE_EMPRESA.logradouro);

  // "S/N" é número de verdade em endereço brasileiro, então o campo é texto.
  const numero = limpar(entrada.numero);
  obrigatorio('numero', numero, 'Informe o número, ou "S/N".', LIMITE_EMPRESA.numero);

  const complemento = limpar(entrada.complemento);
  opcional('complemento', complemento, LIMITE_EMPRESA.complemento);

  const bairro = limpar(entrada.bairro);
  obrigatorio('bairro', bairro, 'Informe o bairro.', LIMITE_EMPRESA.bairro);

  const cidade = limpar(entrada.cidade);
  obrigatorio('cidade', cidade, 'Informe a cidade.', LIMITE_EMPRESA.cidade);

  const uf = limpar(entrada.uf).toUpperCase();
  if (uf === '') erros.uf = 'Escolha a UF.';
  else if (!ufValida(uf)) erros.uf = 'UF desconhecida.';

  const siteBruto = limpar(entrada.site);
  const site = normalizarSite(siteBruto);
  if (siteBruto !== '' && site === null) {
    erros.site = 'Confira o endereço do site, como flexauction.com.br.';
  } else if (site !== null && site.length > LIMITE_EMPRESA.site) {
    erros.site = `Use até ${LIMITE_EMPRESA.site} caracteres.`;
  }

  const emailGeral = limpar(entrada.emailGeral).toLowerCase();
  if (emailGeral === '') erros.emailGeral = 'Informe o e-mail institucional.';
  else if (emailGeral.length > LIMITE_EMPRESA.email) erros.emailGeral = 'E-mail longo demais.';
  else if (!eEnderecoPlausivel(emailGeral)) erros.emailGeral = 'Esse e-mail não parece válido.';

  if (apenasDigitos(entrada.telefoneGeral) === '') {
    erros.telefoneGeral = 'Informe o telefone da empresa.';
  } else if (!telefoneValido(entrada.telefoneGeral)) {
    erros.telefoneGeral = 'Confira o telefone: use DDD e número, como (41) 3333-4444.';
  }

  const representanteNome = limpar(entrada.representanteNome);
  if (representanteNome === '') {
    erros.representanteNome = 'Informe o nome do representante legal.';
  } else if (representanteNome.length > LIMITE_EMPRESA.nome) {
    erros.representanteNome = `Use até ${LIMITE_EMPRESA.nome} caracteres.`;
  } else if (!representanteNome.includes(' ')) {
    erros.representanteNome = 'Informe o nome completo.';
  }

  // CPF é opcional de propósito (seção 4.3: "coletar apenas se necessário").
  // Preenchido, tem de ser válido — CPF errado no contrato é retrabalho.
  const cpfDigitado = apenasDigitos(entrada.representanteCpf);
  let representanteCpf: string | null = null;
  if (cpfDigitado !== '') {
    const analise = analisarCpf(entrada.representanteCpf);
    if (!analise.ok) erros.representanteCpf = analise.mensagem;
    else representanteCpf = analise.valor;
  }

  const representanteCargo = limpar(entrada.representanteCargo);
  obrigatorio(
    'representanteCargo',
    representanteCargo,
    'Informe o cargo do representante.',
    LIMITE_EMPRESA.cargo,
  );

  const representantePoderes = limparTexto(entrada.representantePoderes);
  opcional('representantePoderes', representantePoderes, LIMITE_EMPRESA.poderes);

  const contatos: ContatoEmpresa[] = [];
  for (const grupo of grupos(entrada)) {
    const usado = grupo.nome !== '' || grupo.email !== '' || grupo.telefone !== '';
    if (!usado) continue;

    if (grupo.nome === '') erros[`${grupo.prefixo}Nome`] = 'Informe o nome do contato.';
    else if (grupo.nome.length > LIMITE_EMPRESA.nome) {
      erros[`${grupo.prefixo}Nome`] = `Use até ${LIMITE_EMPRESA.nome} caracteres.`;
    }

    // Um canal basta, e o e-mail é o que a plataforma usa para alcançar a
    // pessoa; pedir os dois travaria o cadastro de quem só tem telefone.
    if (grupo.email === '' && grupo.telefone === '') {
      erros[`${grupo.prefixo}Email`] = 'Informe e-mail ou telefone deste contato.';
    }
    if (grupo.email !== '' && !eEnderecoPlausivel(grupo.email)) {
      erros[`${grupo.prefixo}Email`] = 'Esse e-mail não parece válido.';
    }
    if (grupo.telefone !== '' && !telefoneValido(grupo.telefone)) {
      erros[`${grupo.prefixo}Telefone`] = 'Confira o telefone: use DDD e número.';
    }

    contatos.push({
      tipo: grupo.tipo,
      nome: grupo.nome,
      email: vazioOuNulo(grupo.email),
      telefone: grupo.telefone === '' ? null : normalizarTelefone(grupo.telefone),
    });
  }

  return {
    erros,
    valores: {
      razao_social: razaoSocial,
      nome_fantasia: vazioOuNulo(nomeFantasia),
      inscricao_estadual: vazioOuNulo(inscricaoEstadual),
      inscricao_municipal: vazioOuNulo(inscricaoMunicipal),
      cep,
      logradouro,
      numero,
      complemento: vazioOuNulo(complemento),
      bairro,
      cidade,
      uf,
      site,
      email_geral: emailGeral,
      telefone_geral: normalizarTelefone(entrada.telefoneGeral),
      representante_nome: representanteNome,
      representante_cpf: representanteCpf,
      representante_cargo: representanteCargo,
      representante_poderes: vazioOuNulo(representantePoderes),
    },
    contatos,
  };
}

/** Colunas do lead que este passo governa. Lista única: leitura e escrita a usam. */
export const CAMPOS_EMPRESA = [
  'razao_social',
  'nome_fantasia',
  'inscricao_estadual',
  'inscricao_municipal',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'uf',
  'site',
  'email_geral',
  'telefone_geral',
  'representante_nome',
  'representante_cpf',
  'representante_cargo',
  'representante_poderes',
] as const;

export type LeadDoCadastro = {
  id: string;
  /** Status já conferido contra o catálogo do domínio, não texto solto. */
  status: StatusLead;
  protocolo: string | null;
  cnpj: string;
  razao_social: string;
} & Record<string, string | null>;

/**
 * Cadastro aberto da organização da sessão, se houver.
 *
 * "Aberto" é o que o índice único do schema garante: no máximo um lead por
 * organização fora de ganho, perdido e arquivado. O filtro de tenant é do
 * repositório, não desta consulta.
 */
export function cadastroAberto(db: Banco, ctx: Contexto): LeadDoCadastro | null {
  // Guarda própria, não emprestada da página (D-250): esta linha carrega CNPJ,
  // razão social e o representante legal.
  exigirLeituraDeCadastro(ctx);
  const linhas = repositorio(db, ctx).lista<LeadDoCadastro>('leads', {
    onde: "status NOT IN ('GANHO', 'PERDIDO', 'ARQUIVADO')",
    ordem: { coluna: 'criado_em', direcao: 'desc' },
    limite: 1,
  });
  const lead = linhas[0];
  if (!lead) return null;
  // O CHECK da migração e o catálogo do domínio precisam concordar, e um teste
  // compara as duas listas. Esta guarda é a terceira rede: status fora do
  // catálogo não entra no domínio tipado como se fosse válido.
  if (!eStatusLead(lead.status)) {
    throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
  }
  return lead;
}

/**
 * Cadastro mais recente da organização, **inclusive o já decidido**.
 *
 * Existe por causa do acompanhamento (seção 4.6): a lista de status visíveis ao
 * interessado inclui "aprovado", "não aprovado" e "arquivado", e esses três
 * saem justamente do filtro de `cadastroAberto`. Quem precisa editar continua
 * usando `cadastroAberto`, que é quem garante "um cadastro em preenchimento por
 * organização"; quem só mostra situação usa este.
 */
export function cadastroMaisRecente(db: Banco, ctx: Contexto): LeadDoCadastro | null {
  exigirLeituraDeCadastro(ctx);
  const linhas = repositorio(db, ctx).lista<LeadDoCadastro>('leads', {
    ordem: { coluna: 'criado_em', direcao: 'desc' },
    limite: 1,
  });
  const lead = linhas[0];
  if (!lead) return null;
  if (!eStatusLead(lead.status)) {
    throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
  }
  return lead;
}

export function contatosDoCadastro(
  db: Banco,
  ctx: Contexto,
  leadId: string,
): Record<string, { id: string; nome: string; email: string | null; telefone: string | null }> {
  // Nome, e-mail e telefone de pessoa: leitura com guarda própria.
  exigirLeituraDeCadastro(ctx);
  const linhas = repositorio(db, ctx).lista<{
    id: string;
    tipo: string;
    nome: string;
    email: string | null;
    telefone: string | null;
  }>('lead_contatos', { onde: 'lead_id = ?', parametros: [leadId] });

  const mapa: Record<
    string,
    { id: string; nome: string; email: string | null; telefone: string | null }
  > = {};
  for (const linha of linhas) {
    mapa[linha.tipo] = {
      id: linha.id,
      nome: linha.nome,
      email: linha.email,
      telefone: linha.telefone,
    };
  }
  return mapa;
}

export type MotivoRecusaEmpresa =
  | 'sem_cadastro'
  | 'cadastro_enviado'
  | 'dados_invalidos'
  | 'sem_permissao';

export type ResultadoEmpresa =
  | { ok: true; leadId: string; camposAlterados: string[] }
  | { ok: false; motivo: MotivoRecusaEmpresa; erros?: ErrosEmpresa };

export const MENSAGEM_RECUSA_EMPRESA: Record<
  Exclude<MotivoRecusaEmpresa, 'dados_invalidos'>,
  string
> = {
  sem_cadastro:
    'Não encontramos um cadastro aberto para a sua empresa. Recarregue a página e, se o aviso ' +
    'continuar, fale com a nossa equipe.',
  cadastro_enviado:
    'Este cadastro já foi enviado para análise e não pode mais ser alterado por aqui. Para corrigir ' +
    'alguma informação, responda o e-mail do protocolo ou fale com a nossa equipe.',
  sem_permissao:
    'O seu perfil pode ver o cadastro, mas não alterá-lo. Peça ao administrador da sua empresa para ' +
    'salvar esta etapa ou para ajustar o seu perfil.',
};

export type ContextoSalvar = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

/**
 * Grava os dados da empresa no cadastro aberto da organização da sessão.
 *
 * Tudo em uma transação: lead e contatos descrevem a mesma empresa, e metade
 * gravada é pior que nada gravado — a pessoa veria "salvo" com o endereço novo
 * e o contato financeiro antigo.
 *
 * A trilha recebe uma linha por campo que mudou, com valor anterior e novo
 * (seção 8). O CPF do representante é dado sensível: a trilha registra que o
 * campo mudou, sem repetir o número.
 */
export function salvarDadosEmpresa(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEmpresa,
  contexto: ContextoSalvar,
): ResultadoEmpresa {
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);

  // Todo papel de cliente lê o cadastro; só o administrador o edita
  // (001_base.sql). Antes da varredura da 4.0, nada conferia isto aqui, e
  // financeiro, técnico e consulta salvavam razão social e representante legal.
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };

  // Uma transação só, aberta antes da primeira leitura (D-212, D-272). O
  // status do cadastro e os contatos de agora decidem o que é escrito, e os
  // dois eram lidos antes do BEGIN: cadastro enviado na janela ainda recebia
  // edição, duas gravações concorrentes se sobrescreviam com uma trilha cujo
  // par (anterior, novo) nunca coexistiu, e contato criado por outra sessão
  // fazia o laço tentar inserir de novo, derrubando o salvamento inteiro no
  // índice único. Recusa devolvida daqui não é erro: o COMMIT acontece e a
  // trilha da recusa fica gravada.
  return db.transacao<ResultadoEmpresa>(() => {
    const lead = cadastroAberto(db, ctx);
    if (!lead) return { ok: false, motivo: 'sem_cadastro' };

    if (lead.status !== 'RASCUNHO') {
      registrarEvento(
        db,
        {
          ator: contexto.ator,
          origem: contexto.origem,
          organizationId: orgId,
          acao: ACAO_EMPRESA.recusado,
          entidade: 'leads',
          entidadeId: lead.id,
          detalhe: { motivo: 'cadastro já enviado', status: lead.status },
        },
        agora,
      );
      return { ok: false, motivo: 'cadastro_enviado' };
    }

    const { erros, valores, contatos } = validarDadosEmpresa(entrada);
    if (Object.keys(erros).length > 0) return { ok: false, motivo: 'dados_invalidos', erros };

    const antes: Record<string, unknown> = {};
    for (const campo of CAMPOS_EMPRESA) antes[campo] = lead[campo] ?? null;

    const contatosAntes = contatosDoCadastro(db, ctx, lead.id);
    const tiposEnviados = new Set(contatos.map((c) => c.tipo));

    const depois: Record<string, unknown> = { ...valores };
    // O número do CPF não vai para a trilha; o fato de ter sido informado ou
    // retirado, sim. Auditoria não é lugar de reexibir dado pessoal sensível.
    antes.representante_cpf = antes.representante_cpf ? 'informado' : null;
    depois.representante_cpf = valores.representante_cpf ? 'informado' : null;

    const base = {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: orgId,
      acao: ACAO_EMPRESA.salvo,
      entidade: 'leads',
      entidadeId: lead.id,
    };

    // Escritas e trilha na mesma transação (seção 8): o valor anterior de cada
    // campo só existe aqui, e falha entre gravar e auditar o perderia de vez.
    repo.atualizar('leads', lead.id, { ...valores, atualizado_em: iso });

    // A organização é o registro do tenant e nasce com a razão social do passo
    // 1. Enquanto o cadastro é rascunho, correção aqui vale lá: duas razões
    // sociais divergentes para a mesma empresa confundiriam a análise. Depois
    // do envio nada disso roda — a edição passa pela regra da seção 5.2.
    repo.atualizar('organizations', orgId, {
      razao_social: valores.razao_social,
      nome_fantasia: valores.nome_fantasia,
      atualizado_em: iso,
    });

    for (const contato of contatos) {
      const existente = contatosAntes[contato.tipo];
      if (existente) {
        repo.atualizar('lead_contatos', existente.id, {
          nome: contato.nome,
          email: contato.email,
          telefone: contato.telefone,
          atualizado_em: iso,
        });
      } else {
        repo.inserir('lead_contatos', {
          id: novoId('ctt'),
          lead_id: lead.id,
          tipo: contato.tipo,
          nome: contato.nome,
          email: contato.email,
          telefone: contato.telefone,
          criado_em: iso,
          atualizado_em: iso,
        });
      }
    }

    // Grupo esvaziado some do cadastro, por exclusão lógica: o histórico de
    // quem já foi contato financeiro continua existindo para a trilha.
    for (const tipo of TIPOS_CONTATO_CADASTRO) {
      const existente = contatosAntes[tipo];
      if (existente && !tiposEnviados.has(tipo)) {
        repo.atualizar('lead_contatos', existente.id, {
          excluido_em: iso,
          atualizado_em: iso,
        });
      }
    }

    registrarAlteracao(
      db,
      { ...base, antes, depois, campos: CAMPOS_EMPRESA },
      agora,
    );

    for (const contato of contatos) {
      const existente = contatosAntes[contato.tipo];
      const mudou =
        !existente ||
        existente.nome !== contato.nome ||
        (existente.email ?? null) !== contato.email ||
        (existente.telefone ?? null) !== contato.telefone;
      if (!mudou) continue;
      registrarEvento(
        db,
        {
          ...base,
          acao: ACAO_EMPRESA.contatoSalvo,
          entidade: 'lead_contatos',
          entidadeId: existente?.id ?? null,
          campo: contato.tipo,
          valorAnterior: existente ? { nome: existente.nome, email: existente.email } : null,
          valorNovo: { nome: contato.nome, email: contato.email },
        },
        agora,
      );
    }
    for (const tipo of TIPOS_CONTATO_CADASTRO) {
      const existente = contatosAntes[tipo];
      if (!existente || tiposEnviados.has(tipo)) continue;
      registrarEvento(
        db,
        {
          ...base,
          acao: ACAO_EMPRESA.contatoRemovido,
          entidade: 'lead_contatos',
          entidadeId: existente.id,
          campo: tipo,
          valorAnterior: { nome: existente.nome, email: existente.email },
          valorNovo: null,
        },
        agora,
      );
    }
    const camposAlterados = CAMPOS_EMPRESA.filter(
      (campo) => String(antes[campo] ?? '') !== String(depois[campo] ?? ''),
    );

    return { ok: true, leadId: lead.id, camposAlterados };
  });
}

/**
 * O passo da empresa está completo? É o que diz à tela de acompanhamento se
 * este passo pode ser marcado como concluído, sem guardar um segundo estado
 * em paralelo ao dado — o dado **é** o estado.
 */
export function empresaCompleta(lead: LeadDoCadastro | null): boolean {
  if (!lead) return false;
  const obrigatorios = [
    'razao_social',
    'cep',
    'logradouro',
    'numero',
    'bairro',
    'cidade',
    'uf',
    'email_geral',
    'telefone_geral',
    'representante_nome',
    'representante_cargo',
  ] as const;
  return obrigatorios.every((campo) => {
    const valor = lead[campo];
    return typeof valor === 'string' && valor.trim() !== '';
  });
}
