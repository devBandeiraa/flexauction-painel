/**
 * Leitura da ficha de um interessado no Painel (seção 6.2, item 2).
 *
 * ---------------------------------------------------------------------------
 * Mesmo porteiro da fila, pelo mesmo motivo
 * ---------------------------------------------------------------------------
 * A ficha atravessa organizações como a fila: a equipe da Flex abre o cadastro
 * de qualquer empresa por dever de ofício. Então ela usa o porteiro único de
 * `interessados.ts` (`exigirAcessoDeBackoffice`: escopo `FLEX` + `lead.ler`) e
 * não o repositório, que impõe filtro por organização.
 *
 * O id do lead vem da URL, e é o único dado da requisição que entra na
 * consulta — sempre por `?`, nunca concatenado. A organização **não** vem da
 * requisição: ela é lida do próprio lead, e é esse valor que as ações de
 * escrita usam. É o que impede que trocar um campo escondido do formulário
 * escreva no cadastro de outra empresa.
 *
 * ---------------------------------------------------------------------------
 * O CPF do representante sai mascarado daqui
 * ---------------------------------------------------------------------------
 * A migração `006` afirma que só papel com `documento.sensivel.ler` vê o
 * número inteiro. Essa restrição é a tarefa 3.9. Até ela existir, esta ficha
 * devolve **somente** `representanteCpfMascarado` — nunca o número cheio. Uma
 * tela que mostrasse o CPF a qualquer papel do Painel seria mais difícil de
 * corrigir depois do que começar mascarada.
 *
 * ---------------------------------------------------------------------------
 * Toda linha do banco é copiada para objeto novo antes de sair daqui
 * ---------------------------------------------------------------------------
 * `node:sqlite` devolve linha com protótipo `null`, e o React recusa esse
 * objeto ao passá-lo de componente de servidor para componente de cliente
 * ("Classes or null prototypes are not supported"). A ficha alimenta os três
 * controles, que são de cliente — então nada sai desta função sem ter sido
 * copiado campo a campo. Medido no navegador: 16 erros de console na primeira
 * versão, que devolvia as linhas de contato, de responsável e de histórico como
 * vieram do driver.
 *
 * O mapeamento também tira o `snake_case` da tela: a ficha fala em
 * `responsavelNome`, não em `responsavel_nome`.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirAcessoDeBackoffice } from './interessados.ts';
import { eStatusLead, type StatusLead } from '../dominio/lead-status.ts';
import { eClassificacaoLead, eCanalOrigem, type ClassificacaoLead, type CanalOrigem } from '../dominio/crm.ts';
import { cpfMascarado } from '../dominio/documentos-br.ts';
import { atribuicaoAberta, historicoDeAtribuicoes, type AtribuicaoAberta, type LinhaHistoricoAtribuicao } from './gestao-lead.ts';

/** Situação cadastral do CNPJ (coluna `leads.situacao_cadastral`). */
export const SITUACOES_CADASTRAIS = [
  'NAO_CONSULTADA',
  'ATIVA',
  'INAPTA',
  'SUSPENSA',
  'BAIXADA',
  'NAO_ENCONTRADA',
  'INDISPONIVEL',
] as const;
export type SituacaoCadastral = (typeof SITUACOES_CADASTRAIS)[number];

export function eSituacaoCadastral(valor: unknown): valor is SituacaoCadastral {
  return typeof valor === 'string' && (SITUACOES_CADASTRAIS as readonly string[]).includes(valor);
}

/** Por qual porta o registro entrou (coluna `leads.origem`). */
export const PORTAS_DE_ENTRADA = ['CADASTRO_PUBLICO', 'PAINEL', 'IMPORTACAO'] as const;
export type PortaDeEntrada = (typeof PORTAS_DE_ENTRADA)[number];

export type ContatoDoLead = {
  id: string;
  tipo: string;
  nome: string;
  email: string | null;
  telefone: string | null;
  cargo: string | null;
};

/** Período de responsabilidade comercial, já em objeto plano e camelCase. */
export type PeriodoDeResponsabilidade = {
  id: string;
  responsavelUserId: string | null;
  responsavelNome: string;
  atribuidaEm: string;
  /** `null` é o período em aberto: quem responde hoje. */
  encerradaEm: string | null;
  motivo: string | null;
};

export type OrigemDaFicha = {
  canal: CanalOrigem;
  campanha: string | null;
  indicadoPor: string | null;
  observacao: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
};

export type FichaInteressado = {
  id: string;
  organizationId: string;
  protocolo: string | null;
  status: StatusLead;
  statusEm: string;
  criadoEm: string;
  enviadoEm: string | null;
  atualizadoEm: string;
  classificacao: ClassificacaoLead | null;
  previsaoFechamentoEm: string | null;
  /**
   * Por que o negócio foi perdido, quando foi.
   *
   * Vem com `ativo` porque motivo tirado do catálogo continua legível em lead
   * já perdido (`009_crm.sql`) — e porque o controle de etapa precisa saber
   * disso: oferecer no seletor um motivo desativado faria o servidor recusar
   * uma opção que a própria tela mostrou.
   */
  motivoPerda: { id: string; nome: string; detalhe: string | null; ativo: boolean } | null;
  portaDeEntrada: PortaDeEntrada;

  razaoSocial: string;
  nomeFantasia: string | null;
  cnpj: string;
  inscricaoEstadual: string | null;
  inscricaoMunicipal: string | null;
  situacaoCadastral: SituacaoCadastral;
  situacaoConsultadaEm: string | null;

  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;

  site: string | null;
  emailGeral: string | null;
  telefoneGeral: string | null;

  representanteNome: string | null;
  /** Sempre mascarado. O número inteiro é a tarefa 3.9. */
  representanteCpfMascarado: string | null;
  representanteCargo: string | null;
  representantePoderes: string | null;
  /** Conta que abriu o cadastro na Central, quando existe. */
  representanteConta: { nome: string; email: string } | null;

  contatos: ContatoDoLead[];
  /** Quem responde hoje, ou nada quando o cadastro está na fila sem dono. */
  responsavel: PeriodoDeResponsabilidade | null;
  historicoResponsaveis: PeriodoDeResponsabilidade[];
  origem: OrigemDaFicha | null;

  /**
   * A empresa deste cadastro já tem ficha de cliente, e desde quando
   * (tarefa 3.8).
   *
   * Está aqui porque é a pergunta que o controle de promover faz antes de se
   * desenhar: promover duas vezes é recusado pelo servidor, e botão que só
   * falha é pior que a frase que explica. Vem da organização, não do lead —
   * `cliente_desde` é marca da empresa.
   */
  empresaPromovidaEm: string | null;
  /**
   * A ficha de cliente foi construída a partir de **outro** cadastro desta
   * mesma empresa.
   *
   * A organização é única por CNPJ e pode ter mais de um cadastro ao longo do
   * tempo. Sem esta distinção, a tela diria "já promovida" sem dizer que não
   * foi por este cadastro — e quem lê conclui que os dados desta ficha foram
   * aproveitados, quando o que a ficha de cliente guarda são os do outro.
   */
  empresaPromovidaDeOutroCadastro: boolean;

  /** Agregados do cadastro. Número, nunca lista: a lista é das tarefas 3.6 e 3.9. */
  pendenciasAbertas: number;
  pendenciasTotal: number;
  documentos: number;
  respostasQuestionario: number;
};

type LeadBruto = {
  id: string;
  organization_id: string;
  protocolo: string | null;
  status: string;
  status_em: string;
  criado_em: string;
  enviado_em: string | null;
  atualizado_em: string;
  classificacao: string | null;
  previsao_fechamento_em: string | null;
  motivo_perda_id: string | null;
  motivo_perda_detalhe: string | null;
  origem: string;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string;
  inscricao_estadual: string | null;
  inscricao_municipal: string | null;
  situacao_cadastral: string;
  situacao_consultada_em: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  site: string | null;
  email_geral: string | null;
  telefone_geral: string | null;
  representante_nome: string | null;
  representante_cpf: string | null;
  representante_cargo: string | null;
  representante_poderes: string | null;
  representante_user_id: string | null;
};

/**
 * O lead e a organização dele, pelo porteiro do backoffice.
 *
 * Existe à parte da ficha inteira porque as ações de escrita precisam
 * exatamente disto e de nada mais: o id confirmado e a organização dona. Com
 * ela em mãos, `gestao-lead.ts` faz a conferência por `escopoDeDados` e grava.
 */
export function organizacaoDoLead(
  db: Banco,
  ctx: Contexto,
  leadId: string,
): { id: string; organizationId: string } | null {
  exigirAcessoDeBackoffice(ctx);
  // `id` precisa ser texto: um número ou objeto vindo da URL viraria parâmetro
  // de tipo inesperado no driver, e o erro apareceria longe daqui.
  if (typeof leadId !== 'string' || leadId === '') return null;
  const linha = db.one<{ id: string; organization_id: string }>(
    'SELECT id, organization_id FROM leads WHERE id = ? AND excluido_em IS NULL',
    [leadId],
  );
  return linha ? { id: linha.id, organizationId: linha.organization_id } : null;
}

/**
 * A ficha inteira. `null` quando o cadastro não existe, foi excluído, ou o id
 * é lixo — a tela responde a mesma coisa nos três casos, porque distinguir
 * "não existe" de "existe e você não devia saber" é o que vaza informação.
 */
export function fichaDoInteressado(
  db: Banco,
  ctx: Contexto,
  leadId: string,
): FichaInteressado | null {
  exigirAcessoDeBackoffice(ctx);
  if (typeof leadId !== 'string' || leadId === '') return null;

  const lead = db.one<LeadBruto>(
    `SELECT id, organization_id, protocolo, status, status_em, criado_em, enviado_em,
            atualizado_em, classificacao, previsao_fechamento_em,
            motivo_perda_id, motivo_perda_detalhe, origem,
            razao_social, nome_fantasia, cnpj, inscricao_estadual, inscricao_municipal,
            situacao_cadastral, situacao_consultada_em,
            cep, logradouro, numero, complemento, bairro, cidade, uf,
            site, email_geral, telefone_geral,
            representante_nome, representante_cpf, representante_cargo,
            representante_poderes, representante_user_id
       FROM leads
      WHERE id = ? AND excluido_em IS NULL`,
    [leadId],
  );
  if (!lead) return null;

  const contaBruta = lead.representante_user_id
    ? db.one<{ nome: string; email: string }>(
        'SELECT nome, email FROM users WHERE id = ? AND excluido_em IS NULL',
        [lead.representante_user_id],
      ) ?? null
    : null;
  // Cópia, como todo o resto: esta linha escapou da regra na primeira versão e
  // só não quebrou a tela porque a massa de teste não tinha
  // `representante_user_id` — que o cadastro público grava em todo lead.
  const conta = contaBruta ? { nome: contaBruta.nome, email: contaBruta.email } : null;

  // Sem filtrar `ativo`: motivo tirado do catálogo precisa continuar legível
  // em lead já perdido. Quem decide se ele pode ser **reusado** é a tela, pelo
  // campo `ativo` que vai junto.
  const motivoBruto = lead.motivo_perda_id
    ? db.one<{ id: string; nome: string; ativo: number }>(
        'SELECT id, nome, ativo FROM motivos_perda WHERE id = ?',
        [lead.motivo_perda_id],
      ) ?? null
    : null;
  const motivoRegistrado = motivoBruto
    ? {
        id: motivoBruto.id,
        nome: motivoBruto.nome,
        detalhe: lead.motivo_perda_detalhe,
        ativo: motivoBruto.ativo === 1,
      }
    : null;

  const contatos = db.query<{
    id: string;
    tipo: string;
    nome: string;
    email: string | null;
    telefone: string | null;
    cargo: string | null;
  }>(
    `SELECT id, tipo, nome, email, telefone, cargo
       FROM lead_contatos
      WHERE lead_id = ? AND excluido_em IS NULL
      ORDER BY CASE tipo
                 WHEN 'REPRESENTANTE_LEGAL' THEN 1
                 WHEN 'COMERCIAL' THEN 2
                 WHEN 'FINANCEIRO' THEN 3
                 WHEN 'TECNICO' THEN 4
                 ELSE 5
               END,
               nome COLLATE NOCASE ASC`,
    [leadId],
  );

  const origemBruta = db.one<{
    canal: string;
    campanha: string | null;
    indicado_por: string | null;
    observacao: string | null;
    utm_source: string | null;
    utm_medium: string | null;
    utm_campaign: string | null;
    utm_term: string | null;
    utm_content: string | null;
  }>(
    // `organization_id` no `WHERE` mesmo com a função já escopada: a tabela é
    // multiempresa, e consulta crua sem o filtro é o hábito que a próxima
    // leitura copia (achado 2 da revisão da 3.16).
    `SELECT canal, campanha, indicado_por, observacao,
            utm_source, utm_medium, utm_campaign, utm_term, utm_content
       FROM lead_origens
      WHERE lead_id = ? AND organization_id = ?`,
    [leadId, lead.organization_id],
  );

  // A marca de promoção vive na organização, e é lida com o id que o próprio
  // lead aponta — nunca com id vindo de fora.
  const empresa = db.one<{ cliente_desde: string | null; lead_origem_id: string | null }>(
    'SELECT cliente_desde, lead_origem_id FROM organizations WHERE id = ? AND excluido_em IS NULL',
    [lead.organization_id],
  );

  const agregados = db.one<{
    pendencias_abertas: number;
    pendencias_total: number;
    documentos: number;
    respostas: number;
  }>(
    `SELECT (SELECT COUNT(*) FROM lead_pendencias WHERE lead_id = ? AND status = 'ABERTA')
              AS pendencias_abertas,
            (SELECT COUNT(*) FROM lead_pendencias WHERE lead_id = ?) AS pendencias_total,
            (SELECT COUNT(*) FROM documentos WHERE lead_id = ? AND excluido_em IS NULL)
              AS documentos,
            (SELECT COUNT(*) FROM lead_respostas_questionario WHERE lead_id = ?) AS respostas`,
    [leadId, leadId, leadId, leadId],
  );

  return {
    id: lead.id,
    organizationId: lead.organization_id,
    protocolo: lead.protocolo,
    // Status fora do catálogo levanta: a ficha é a tela em que a pessoa decide
    // classificar e atribuir, e decidir sobre um estado que o domínio não
    // entende é pior que ver o erro.
    status: exigirStatus(lead.status),
    statusEm: lead.status_em,
    criadoEm: lead.criado_em,
    enviadoEm: lead.enviado_em,
    atualizadoEm: lead.atualizado_em,
    classificacao: eClassificacaoLead(lead.classificacao) ? lead.classificacao : null,
    previsaoFechamentoEm: lead.previsao_fechamento_em,
    motivoPerda: motivoRegistrado,
    portaDeEntrada: (PORTAS_DE_ENTRADA as readonly string[]).includes(lead.origem)
      ? (lead.origem as PortaDeEntrada)
      : 'CADASTRO_PUBLICO',

    razaoSocial: lead.razao_social,
    nomeFantasia: lead.nome_fantasia,
    cnpj: lead.cnpj,
    inscricaoEstadual: lead.inscricao_estadual,
    inscricaoMunicipal: lead.inscricao_municipal,
    situacaoCadastral: eSituacaoCadastral(lead.situacao_cadastral)
      ? lead.situacao_cadastral
      : 'NAO_CONSULTADA',
    situacaoConsultadaEm: lead.situacao_consultada_em,

    cep: lead.cep,
    logradouro: lead.logradouro,
    numero: lead.numero,
    complemento: lead.complemento,
    bairro: lead.bairro,
    cidade: lead.cidade,
    uf: lead.uf,

    site: lead.site,
    emailGeral: lead.email_geral,
    telefoneGeral: lead.telefone_geral,

    representanteNome: lead.representante_nome,
    representanteCpfMascarado: lead.representante_cpf
      ? cpfMascarado(lead.representante_cpf)
      : null,
    representanteCargo: lead.representante_cargo,
    representantePoderes: lead.representante_poderes,
    representanteConta: conta,

    // Cada lista é copiada para objeto novo: linha de `node:sqlite` tem
    // protótipo `null` e o React a recusa na fronteira servidor/cliente.
    contatos: contatos.map((c) => ({
      id: c.id,
      tipo: c.tipo,
      nome: c.nome,
      email: c.email,
      telefone: c.telefone,
      cargo: c.cargo,
    })),
    responsavel: periodo(atribuicaoAberta(db, ctx, lead.id, lead.organization_id)),
    historicoResponsaveis: historicoDeAtribuicoes(db, ctx, lead.id, lead.organization_id)
      .map((l) => periodo(l))
      .filter((l): l is PeriodoDeResponsabilidade => l !== null),
    origem: origemBruta
      ? {
          canal: eCanalOrigem(origemBruta.canal) ? origemBruta.canal : 'NAO_INFORMADO',
          campanha: origemBruta.campanha,
          indicadoPor: origemBruta.indicado_por,
          observacao: origemBruta.observacao,
          utmSource: origemBruta.utm_source,
          utmMedium: origemBruta.utm_medium,
          utmCampaign: origemBruta.utm_campaign,
          utmTerm: origemBruta.utm_term,
          utmContent: origemBruta.utm_content,
        }
      : null,

    empresaPromovidaEm: empresa?.cliente_desde ?? null,
    empresaPromovidaDeOutroCadastro: Boolean(
      empresa?.cliente_desde && empresa.lead_origem_id !== lead.id,
    ),

    pendenciasAbertas: Number(agregados?.pendencias_abertas ?? 0),
    pendenciasTotal: Number(agregados?.pendencias_total ?? 0),
    documentos: Number(agregados?.documentos ?? 0),
    respostasQuestionario: Number(agregados?.respostas ?? 0),
  };
}

/**
 * Linha de `lead_atribuicoes` → período plano em camelCase.
 *
 * Aceita a forma aberta (sem `encerrada_em`) e a do histórico, que a tem: o
 * período em aberto é o que tem `encerradaEm === null`, e os dois viram o mesmo
 * tipo para a tela não ter dois jeitos de ler a mesma coisa.
 */
function periodo(
  linha: AtribuicaoAberta | LinhaHistoricoAtribuicao | null,
): PeriodoDeResponsabilidade | null {
  if (!linha) return null;
  return {
    id: linha.id,
    responsavelUserId: linha.responsavel_user_id,
    responsavelNome: linha.responsavel_nome,
    atribuidaEm: linha.atribuida_em,
    encerradaEm: 'encerrada_em' in linha ? linha.encerrada_em : null,
    motivo: linha.motivo,
  };
}

function exigirStatus(valor: string): StatusLead {
  if (!eStatusLead(valor)) {
    throw new Error(`Status de lead desconhecido no banco: ${String(valor)}`);
  }
  return valor;
}

const ROTULO_SITUACAO: Record<SituacaoCadastral, string> = {
  NAO_CONSULTADA: 'Não consultada',
  ATIVA: 'Ativa',
  INAPTA: 'Inapta',
  SUSPENSA: 'Suspensa',
  BAIXADA: 'Baixada',
  NAO_ENCONTRADA: 'Não encontrada',
  INDISPONIVEL: 'Consulta indisponível',
};

export function situacaoCadastralRotulo(valor: string | null | undefined): string {
  return eSituacaoCadastral(valor) ? ROTULO_SITUACAO[valor] : 'Não consultada';
}

const ROTULO_PORTA: Record<PortaDeEntrada, string> = {
  CADASTRO_PUBLICO: 'Cadastro público',
  PAINEL: 'Lançado no Painel',
  IMPORTACAO: 'Importação',
};

export function portaDeEntradaRotulo(valor: PortaDeEntrada): string {
  return ROTULO_PORTA[valor];
}

const ROTULO_CONTATO: Record<string, string> = {
  REPRESENTANTE_LEGAL: 'Representante legal',
  COMERCIAL: 'Comercial',
  FINANCEIRO: 'Financeiro',
  TECNICO: 'Técnico',
  OUTRO: 'Outro contato',
};

export function tipoContatoRotulo(valor: string): string {
  return ROTULO_CONTATO[valor] ?? 'Outro contato';
}

/** Endereço em uma linha, só com o que existe. */
export function enderecoEmLinha(ficha: FichaInteressado): string | null {
  const rua = [ficha.logradouro, ficha.numero].filter(Boolean).join(', ');
  const partes = [
    [rua, ficha.complemento].filter(Boolean).join(' — '),
    ficha.bairro,
    [ficha.cidade, ficha.uf].filter(Boolean).join('/'),
  ].filter((p) => p !== '');
  const linha = partes.join(' · ');
  return linha === '' ? null : linha;
}
