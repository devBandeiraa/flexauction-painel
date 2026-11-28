/**
 * O que as telas de revisão e de acompanhamento mostram (seção 4.6, tarefa 2.14b).
 *
 * A regra de envio é de `lib/cadastro/envio.ts` — protocolo, transição de
 * status, pendências e aviso saem de lá. O que mora aqui é só a
 * **apresentação**: em que grupos os campos aparecem, com que rótulo, em que
 * formato, e qual passo corrige cada grupo. Mesma divisão da tela de
 * documentos e da do questionário.
 *
 * Três escolhas que vale explicar:
 *
 *  * **campo vazio aparece, não desaparece.** A revisão existe para a pessoa
 *    conferir antes de enviar, e um campo opcional omitido é indistinguível de
 *    um campo que ela esqueceu. Então o rótulo fica, com "Não informado" no
 *    lugar do valor — em cinza, que é o que separa "em branco de propósito" de
 *    "faltou";
 *  * **cada grupo diz qual passo o corrige.** "Corrigir" é a promessa da
 *    especificação ("exibir resumo para revisão antes do envio") feita útil: de
 *    nada serve ver o erro sem o caminho de volta. A rota vem de `passos.ts`,
 *    nunca escrita à mão aqui;
 *  * **o acompanhamento lê o cadastro mais recente, não o aberto.** "Aprovado",
 *    "não aprovado" e "arquivado" são status que a seção 4.6 manda mostrar ao
 *    interessado, e os três ficam fora de `cadastroAberto`.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import {
  cpfMascarado,
  formatarCep,
  formatarCnpj,
  formatarCpf,
  formatarTelefone,
} from '../dominio/documentos-br.ts';
import { descricaoPublica, rotuloPublico, type StatusLead } from '../dominio/lead-status.ts';
import {
  obrigatoriedadeConhecida,
  rotuloPublicoDocumento,
  satisfazExigencia,
  type Obrigatoriedade,
  type StatusDocumento,
} from '../dominio/documentos.ts';
import {
  cadastroAberto,
  cadastroMaisRecente,
  contatosDoCadastro,
  ROTULO_CONTATO,
  TIPOS_CONTATO_CADASTRO,
  type LeadDoCadastro,
} from './dados-empresa.ts';
import {
  exigenciasDeDocumento,
  pendenciasDoEnvio,
  revisarQuestionario,
  type ExigenciaDocumento,
  type Pendencia,
  type RespostaRevisada,
} from './envio.ts';
import { obrigatoriasFaltando, respostasDoCadastro } from './questionario.ts';
import { ROTA_DOCUMENTOS, ROTA_EMPRESA, ROTA_QUESTIONARIO } from './passos.ts';
import { podeEditarCadastro } from './guardas.ts';

export type ItemRevisao = {
  rotulo: string;
  /** Valor já formatado. `null` quer dizer "não informado". */
  valor: string | null;
};

export type GrupoRevisao = {
  chave: string;
  titulo: string;
  /** Passo que corrige este grupo. */
  rota: string;
  itens: readonly ItemRevisao[];
};

export type DocumentoRevisado = {
  chave: string;
  nome: string;
  obrigatoriedade: Obrigatoriedade;
  status: StatusDocumento;
  /** Rótulo do status como o interessado o lê. */
  rotulo: string;
  /**
   * `true` quando este documento é obrigatório e ainda não tem arquivo.
   *
   * É **a mesma regra de `pendenciasDoEnvio`**, e não `satisfazExigencia`: o
   * envio exige o documento *enviado*, não aprovado, porque a análise é da
   * equipe e acontece depois. Usar a outra função aqui fez a tela se
   * contradizer — "nenhuma pendência" no alto e "faltam 2 documentos" embaixo,
   * com dois arquivos já anexados esperando análise.
   */
  faltaAnexar: boolean;
  /** `true` quando a equipe já aprovou este documento. */
  aprovado: boolean;
};

export type VisaoRevisao = {
  lead: LeadDoCadastro;
  /** Dados cadastrais em grupos, na ordem em que a tela os desenha. */
  grupos: readonly GrupoRevisao[];
  documentos: readonly DocumentoRevisado[];
  /** Rota do passo que anexa documento. Fica na visão para a tela não escrevê-la. */
  rotaDocumentos: string;
  questionario: readonly RespostaRevisada[];
  rotaQuestionario: string;
  /** Quantas perguntas obrigatórias seguem sem resposta. */
  questionarioFaltando: number;
  /** O que falta antes de enviar, com a rota de correção de cada item. */
  pendencias: readonly Pendencia[];
  /** `true` quando o botão de enviar pode ficar ativo. */
  podeEnviar: boolean;
  /** `true` quando este cadastro já saiu de rascunho. */
  cadastroEnviado: boolean;
  /**
   * `true` quando o link "Corrigir" de cada bloco leva a algum lugar útil.
   *
   * Corrigir é editar: sem `cadastro.editar`, ou com o cadastro já enviado, o
   * link levaria a um passo que recusa a gravação — convite a uma recusa.
   */
  podeCorrigir: boolean;
};

/**
 * Título da tela de acompanhamento por status.
 *
 * Separado de `rotuloPublico`: o rótulo é a etiqueta de uma linha de lista
 * ("Enviado"), e este é a manchete de uma página ("Cadastro enviado para
 * análise"). Os dois precisam concordar, e nenhum dos dois promete acesso ao
 * sistema de leilões — nem o de `GANHO`, porque a liberação depende de contrato
 * formalizado e provisionamento.
 */
export const TITULO_ACOMPANHAMENTO: Record<StatusLead, string> = {
  RASCUNHO: 'Cadastro em preenchimento',
  ENVIADO: 'Cadastro enviado para análise',
  EM_ANALISE: 'Cadastro em análise',
  AGUARDANDO_DOCUMENTOS: 'Precisamos de mais uma coisa',
  QUALIFICADO: 'Cadastro em análise',
  REUNIAO: 'Cadastro em análise',
  PROPOSTA: 'Proposta enviada para a sua empresa',
  NEGOCIACAO: 'Condições em negociação',
  GANHO: 'Proposta aprovada',
  PERDIDO: 'Não seguimos com a contratação',
  ARQUIVADO: 'Cadastro arquivado',
};

/** O que acontece a seguir, do lado da Flex, em uma frase. */
export const PROXIMO_PASSO: Record<StatusLead, string> = {
  RASCUNHO: 'Termine os passos que faltam e envie quando quiser.',
  ENVIADO:
    'Nossa equipe confere os dados e os documentos e entra em contato pelo e-mail do representante.',
  EM_ANALISE: 'Se faltar algum documento ou informação, pedimos por e-mail e avisamos aqui.',
  // Desde a tarefa 2.15 o pedido aparece nesta mesma tela, acima. Mandar a
  // pessoa procurar no e-mail o que está na frente dela era a frase de quando
  // o e-mail era o único lugar onde o pedido existia.
  AGUARDANDO_DOCUMENTOS:
    'O que falta está no pedido acima; a análise continua assim que ele for atendido.',
  QUALIFICADO: 'Se faltar algum documento ou informação, pedimos por e-mail e avisamos aqui.',
  REUNIAO: 'Nossa equipe combina com você uma conversa para entender a operação.',
  PROPOSTA: 'Avalie a proposta que enviamos por e-mail e fale com a nossa equipe comercial.',
  NEGOCIACAO: 'Estamos ajustando as condições com a pessoa que representa a sua empresa.',
  GANHO:
    'Os próximos passos são a formalização do contrato e a implantação. O acesso ao sistema de ' +
    'leilões é liberado depois do provisionamento técnico.',
  PERDIDO: 'Se a sua empresa quiser retomar, fale com a nossa equipe pelo contato do site.',
  ARQUIVADO: 'Para reabrir, fale com a nossa equipe pelo contato do site.',
};

export type VisaoAcompanhamento = {
  protocolo: string | null;
  /** Manchete da página, concordando com o status. */
  titulo: string;
  /** O que acontece a seguir, em uma frase. */
  proximoPasso: string;
  razaoSocial: string;
  cnpj: string;
  status: StatusLead;
  statusPublico: string;
  descricaoStatus: string;
  /** Data e hora do envio, já em texto de Brasília. */
  enviadoEm: string | null;
  /** `true` quando a Flex pediu documento ou informação a mais. */
  aguardaResposta: boolean;
  /** `true` quando o cadastro teve decisão comercial e não segue em análise. */
  encerrado: boolean;
};

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/** Formata só quando há valor: `formatarCnpj('')` devolveria string vazia. */
function formatado(
  valor: string | null | undefined,
  formatar: (bruto: string) => string,
): string | null {
  const texto = limpar(valor);
  return texto === null ? null : formatar(texto);
}

/** `Rua Tal, 120 — Sala 3` em uma linha, sem vírgula sobrando. */
function logradouroCompleto(lead: LeadDoCadastro): string | null {
  const rua = limpar(lead.logradouro);
  if (!rua) return null;
  const numero = limpar(lead.numero);
  const complemento = limpar(lead.complemento);
  const base = numero ? `${rua}, ${numero}` : rua;
  return complemento ? `${base} — ${complemento}` : base;
}

/** `Campinas / SP` ou só o que existir. */
function cidadeUf(lead: LeadDoCadastro): string | null {
  const cidade = limpar(lead.cidade);
  const uf = limpar(lead.uf);
  if (cidade && uf) return `${cidade} / ${uf}`;
  return cidade ?? uf;
}

/**
 * Os grupos de dados cadastrais.
 *
 * A ordem é a do formulário da empresa, e não uma ordem nova: quem acabou de
 * preencher reconhece a sequência, e "corrigir" cai no mesmo lugar da página
 * que a pessoa lembra.
 */
export function gruposDaRevisao(
  lead: LeadDoCadastro,
  contatos: ReturnType<typeof contatosDoCadastro>,
  opcoes: { cpfIntegral?: boolean } = {},
): GrupoRevisao[] {
  // Mascarado por omissão: quem chama tem de dizer que pode ver o CPF inteiro.
  const cpf = opcoes.cpfIntegral === true ? formatarCpf : cpfMascarado;
  const grupos: GrupoRevisao[] = [
    {
      chave: 'identificacao',
      titulo: 'Identificação',
      rota: ROTA_EMPRESA,
      itens: [
        { rotulo: 'CNPJ', valor: formatado(lead.cnpj, formatarCnpj) },
        { rotulo: 'Razão social', valor: limpar(lead.razao_social) },
        { rotulo: 'Nome fantasia', valor: limpar(lead.nome_fantasia) },
        { rotulo: 'Inscrição estadual', valor: limpar(lead.inscricao_estadual) },
        { rotulo: 'Inscrição municipal', valor: limpar(lead.inscricao_municipal) },
      ],
    },
    {
      chave: 'endereco',
      titulo: 'Endereço',
      rota: ROTA_EMPRESA,
      itens: [
        { rotulo: 'CEP', valor: formatado(lead.cep, formatarCep) },
        { rotulo: 'Logradouro', valor: logradouroCompleto(lead) },
        { rotulo: 'Bairro', valor: limpar(lead.bairro) },
        { rotulo: 'Cidade e UF', valor: cidadeUf(lead) },
      ],
    },
    {
      chave: 'contato',
      titulo: 'Contato da empresa',
      rota: ROTA_EMPRESA,
      itens: [
        { rotulo: 'E-mail geral', valor: limpar(lead.email_geral) },
        { rotulo: 'Telefone', valor: formatado(lead.telefone_geral, formatarTelefone) },
        { rotulo: 'Site', valor: limpar(lead.site) },
      ],
    },
    {
      chave: 'representante',
      titulo: 'Representante legal',
      rota: ROTA_EMPRESA,
      itens: [
        { rotulo: 'Nome', valor: limpar(lead.representante_nome) },
        // CPF inteiro só para quem edita o cadastro, mascarado para os outros.
        // Quem edita é o administrador que informou o dado: para ele a máscara
        // esconderia justamente o erro de digitação que a revisão pega. Os outros
        // papéis da empresa (consulta, financeiro, técnico) leem o cadastro sem
        // precisar do CPF do representante, e dado pessoal que a tela não usa é
        // dado que ela não mostra.
        { rotulo: 'CPF', valor: formatado(lead.representante_cpf, cpf) },
        { rotulo: 'Cargo', valor: limpar(lead.representante_cargo) },
        { rotulo: 'Poderes de representação', valor: limpar(lead.representante_poderes) },
      ],
    },
  ];

  // Contato financeiro e técnico são opcionais no formulário, e o grupo aparece
  // mesmo vazio: é a forma de a pessoa lembrar que pode informar quem cuida da
  // nota fiscal e quem cuida do servidor antes de a conversa começar.
  grupos.push({
    chave: 'contatos',
    titulo: 'Contatos adicionais',
    rota: ROTA_EMPRESA,
    itens: TIPOS_CONTATO_CADASTRO.flatMap((tipo) => {
      const contato = contatos[tipo];
      const rotulo = ROTULO_CONTATO[tipo];
      if (!contato) return [{ rotulo, valor: null }];
      const partes = [
        contato.nome,
        limpar(contato.email),
        formatado(contato.telefone, formatarTelefone),
      ].filter((parte): parte is string => typeof parte === 'string' && parte !== '');
      return [{ rotulo, valor: partes.length > 0 ? partes.join(' · ') : null }];
    }),
  });

  return grupos;
}

function revisarDocumentos(exigencias: readonly ExigenciaDocumento[]): DocumentoRevisado[] {
  return exigencias.map((exigencia) => {
    const obrigatoriedade = obrigatoriedadeConhecida(exigencia.obrigatoriedade);
    return {
      chave: exigencia.chave,
      nome: exigencia.nome,
      obrigatoriedade,
      status: exigencia.status,
      rotulo: rotuloPublicoDocumento(exigencia.status),
      faltaAnexar: obrigatoriedade === 'OBRIGATORIO' && exigencia.status === 'AUSENTE',
      aprovado: satisfazExigencia(exigencia.status),
    };
  });
}

/** Tudo o que a tela de revisão desenha. `null` quando não há cadastro aberto. */
export function visaoDaRevisao(db: Banco, ctx: Contexto): VisaoRevisao | null {
  const lead = cadastroAberto(db, ctx);
  if (!lead) return null;

  const respostas = respostasDoCadastro(db, ctx, lead.id);
  const pendencias = pendenciasDoEnvio(db, ctx, lead);

  return {
    lead,
    grupos: gruposDaRevisao(lead, contatosDoCadastro(db, ctx, lead.id), {
      cpfIntegral: podeEditarCadastro(ctx),
    }),
    documentos: revisarDocumentos(exigenciasDeDocumento(db, ctx, lead.id)),
    rotaDocumentos: ROTA_DOCUMENTOS,
    questionario: revisarQuestionario(respostas),
    rotaQuestionario: ROTA_QUESTIONARIO,
    questionarioFaltando: obrigatoriasFaltando(respostas).length,
    pendencias,
    // Mesma condição de `resumoDoCadastro`, e de propósito: a tela não decide
    // se pode enviar — ela desenha a decisão que o serviço de envio toma.
    podeEnviar: lead.status === 'RASCUNHO' && pendencias.length === 0,
    cadastroEnviado: lead.status !== 'RASCUNHO',
    podeCorrigir: lead.status === 'RASCUNHO' && podeEditarCadastro(ctx),
  };
}

/** Situação do cadastro para o interessado. `null` quando a organização não tem cadastro. */
export function visaoDoAcompanhamento(db: Banco, ctx: Contexto): VisaoAcompanhamento | null {
  const lead = cadastroMaisRecente(db, ctx);
  if (!lead) return null;

  return {
    protocolo: lead.protocolo,
    titulo: TITULO_ACOMPANHAMENTO[lead.status],
    proximoPasso: PROXIMO_PASSO[lead.status],
    razaoSocial: lead.razao_social,
    cnpj: formatado(lead.cnpj, formatarCnpj) ?? lead.cnpj,
    status: lead.status,
    statusPublico: rotuloPublico(lead.status),
    descricaoStatus: descricaoPublica(lead.status),
    enviadoEm: lead.enviado_em ? dataHoraBR(lead.enviado_em) : null,
    aguardaResposta: lead.status === 'AGUARDANDO_DOCUMENTOS',
    encerrado: lead.status === 'GANHO' || lead.status === 'PERDIDO' || lead.status === 'ARQUIVADO',
  };
}

export { ROTA_DOCUMENTOS, ROTA_EMPRESA, ROTA_QUESTIONARIO };
