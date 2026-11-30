/**
 * Acesso a documento: emissão de link, entrega do arquivo e registro de quem
 * viu o quê (seção 4.4, "registro de download/visualização", e seção 8).
 *
 * **O arquivo só sai por aqui.** Nenhuma rota lê o armazenamento direto, e a
 * porta não emite URL de leitura direta. Este módulo é o funil, e o funil
 * confere, em ordem:
 *
 *   1. a assinatura e a validade do bilhete, e que ele foi emitido para a
 *      organização da sessão (`link-assinado.ts`);
 *   2. que o documento e a versão existem **dentro do tenant da sessão** — a
 *      leitura passa pelo repositório, então id de outra empresa não devolve
 *      linha, mesmo tendo bilhete bem formado;
 *   3. a permissão: `documento.ler` para qualquer documento e, nos tipos
 *      marcados como sensíveis, também `documento.sensivel.ler` (seção 6.6: a
 *      pessoa de suporte e a técnica não veem documento sensível);
 *   4. o resultado do antivírus: arquivo infectado ou ainda não varrido não é
 *      entregue (`arquivoLiberavel`).
 *
 * **Onde o acesso é registrado.** Duas tabelas, de propósito e sem duplicação
 * de verdade:
 *
 *   * `documento_acessos` é o registro completo, e é o que a tela do documento
 *     lista. Ele guarda coisa que não é alteração de campo: emissão de link,
 *     validade do link, visualização, download e recusa com motivo;
 *   * `audit_log` recebe **só** visualização, download e recusa, porque a
 *     seção 6.10 manda a auditoria consultável responder "quem acessou o
 *     documento do cliente X". Emissão de link não vai: ela acontece a cada
 *     render de lista e afogaria a trilha sem dizer nada que o acesso seguinte
 *     não diga melhor.
 *
 * As duas escritas saem de uma função só (`registrarAcesso`), para não existir
 * caminho que grave numa e esqueça a outra.
 *
 * **Duas áreas, uma organização resolvida no servidor.** Quem é CLIENTE tem a
 * organização na sessão e não pode pedir outra: `escopoDeDados` levanta erro se
 * tentar. Quem é da Flex não tem organização própria e precisa dizer de qual
 * cliente está falando — a análise documental (tarefa 3.6b) passa isso em
 * `opcoes.organizacao`, no mesmo desenho que os leitores de `upload.ts` já
 * usam.
 *
 * E esse valor **não** vem do formulário nem da URL: a rota do Painel resolve a
 * organização a partir do próprio dossiê (`organizacaoDoDocumento`), que é o
 * mesmo desenho de `borda-painel.ts` resolvendo a organização pelo lead. O que
 * a requisição carrega é o id do documento, e id é conferido contra o banco;
 * organização vinda da requisição seria o campo escondido que trocar no
 * navegador abre o cadastro de outra empresa (D-100).
 */
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { pode, exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import { arquivoLiberavel, type AcaoAcesso } from '../dominio/documentos.ts';
import { portaArmazenamento, type PortaArmazenamento } from '../integracoes/armazenamento/index.ts';
import {
  emitirLink,
  verificarLink,
  descricaoDoMotivo,
  LinkInvalidoError,
  type AcaoLink,
} from './link-assinado.ts';
import type { VersaoDocumento } from './upload.ts';

/**
 * Endereço da rota que emite o bilhete e entrega o arquivo na Central.
 *
 * Mora aqui, e não no arquivo da rota: a tela precisa do endereço para montar o
 * link, e importar um módulo `route.ts` de dentro de uma página arrastaria o
 * manipulador HTTP para o pacote da página.
 */
export const ROTA_ARQUIVO = '/central/arquivo';

/**
 * Pasta de documentos da empresa, na Central (tarefa 4.7).
 *
 * Mora aqui pelo mesmo motivo de `ROTA_ARQUIVO`: a rota do arquivo precisa
 * saber para onde voltar quando recusa, e importar `lib/central/documentos.ts`
 * de dentro dela arrastaria o repositório, os grupos e a complementação para o
 * manipulador HTTP.
 */
export const ROTA_DOCUMENTOS_CENTRAL = '/central/documentos';

/**
 * Endereço equivalente no Painel. Rota própria, e não a mesma com outra
 * sessão: a da Central volta para a lista de documentos do cadastro quando
 * recusa, e a do Painel volta para a ficha do interessado.
 */
export const ROTA_ARQUIVO_PAINEL = '/admin/arquivo';

export const ACAO_ACESSO_AUDITORIA = {
  visualizado: 'documento.visualizado',
  baixado: 'documento.baixado',
  recusado: 'documento.acesso_recusado',
} as const;

export type MotivoRecusaAcesso =
  | 'link_invalido'
  | 'sem_permissao'
  | 'sem_permissao_sensivel'
  | 'nao_encontrado'
  | 'arquivo_nao_liberado'
  /**
   * O registro existe e a leitura falhou no armazenamento. Separado de
   * `nao_encontrado`, que fala do registro, porque o que se faz é outro: aqui
   * não adianta conferir o id, é a cópia do arquivo que precisa ser
   * investigada. Achado no navegador, com registro em banco apontando para
   * objeto inexistente — a rota devolvia 500 e a página de erro do framework.
   */
  | 'arquivo_indisponivel';

/**
 * Os motivos de recusa, em lista, para validar valor que vem de fora.
 *
 * A lista nasce de um `Record<MotivoRecusaAcesso, true>`, e não de um array com
 * `satisfies`: o array aceitaria lista incompleta sem erro, e um motivo novo
 * ficaria de fora da guarda em silêncio — a ficha deixaria de avisar aquela
 * recusa. O `Record` cobra o motivo novo no typecheck.
 */
const TODOS_OS_MOTIVOS: Record<MotivoRecusaAcesso, true> = {
  link_invalido: true,
  sem_permissao: true,
  sem_permissao_sensivel: true,
  nao_encontrado: true,
  arquivo_nao_liberado: true,
  arquivo_indisponivel: true,
};

export const MOTIVOS_RECUSA_ACESSO = Object.keys(
  TODOS_OS_MOTIVOS,
) as readonly MotivoRecusaAcesso[];

/** Texto de fora é motivo conhecido? `includes` não alcança o protótipo. */
export function eMotivoRecusaAcesso(valor: unknown): valor is MotivoRecusaAcesso {
  return typeof valor === 'string' && (MOTIVOS_RECUSA_ACESSO as readonly string[]).includes(valor);
}

export type ContextoAcesso = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
  armazenamento?: PortaArmazenamento;
};

export type ResultadoLink =
  | { ok: true; token: string; expiraEm: string }
  | { ok: false; motivo: MotivoRecusaAcesso };

export type ResultadoEntrega =
  | {
      ok: true;
      conteudo: Uint8Array;
      nomeOriginal: string;
      tipoMime: string;
      tamanhoBytes: number;
    }
  | { ok: false; motivo: MotivoRecusaAcesso };

type LinhaDossie = {
  id: string;
  organization_id: string;
  tipo_documento_id: string;
  titulo: string | null;
  excluido_em: string | null;
};

/**
 * Grava o acesso nas duas tabelas. Único caminho de escrita.
 *
 * `detalhe` não leva nada do conteúdo do arquivo: nome, tipo e tamanho são
 * metadados que a própria versão já guarda, e o que interessa à trilha é quem,
 * quando, de onde e qual versão.
 */
function registrarAcesso(
  db: Banco,
  ctx: Contexto,
  contexto: ContextoAcesso,
  dados: {
    documentoId: string;
    versaoId: string | null;
    acao: AcaoAcesso;
    motivo?: string | null;
    linkExpiraEm?: string | null;
  },
  agora: Date,
  organizacao?: string | null,
): void {
  const iso = agora.toISOString();
  // Um ponto só decide a organização do registro e a da trilha: duas chamadas
  // a `escopoDeDados` poderiam divergir se uma recebesse o parâmetro e a outra
  // não — e o acesso ficaria arquivado numa empresa e auditado em outra.
  const orgId = escopoDeDados(ctx, organizacao);

  // As duas gravações do acesso — a linha do dossiê e a da trilha global —
  // entram na mesma transação: falha entre elas deixaria o download contado de
  // um lado e invisível do outro, e a seção 8 pede os dois (ver D-256).
  db.transacao(() => {
    repositorio(db, ctx).inserir('documento_acessos', {
      id: novoId('dac'),
      documento_id: dados.documentoId,
      versao_id: dados.versaoId,
      acao: dados.acao,
      user_id: ctx.userId ?? null,
      user_email: contexto.ator.email ?? null,
      area: contexto.origem.area === 'PAINEL' ? 'PAINEL' : 'CENTRAL',
      origem_ip: contexto.origem.ip ?? null,
      origem_user_agent: contexto.origem.userAgent ?? null,
      motivo: dados.motivo ?? null,
      link_expira_em: dados.linkExpiraEm ?? null,
      ocorrido_em: iso,
    }, orgId);

    // Emissão de link fica fora da trilha global: ver o cabeçalho do módulo.
    if (dados.acao === 'LINK_EMITIDO') return;

    const acaoAuditoria =
      dados.acao === 'DOWNLOAD'
        ? ACAO_ACESSO_AUDITORIA.baixado
        : dados.acao === 'VISUALIZACAO'
          ? ACAO_ACESSO_AUDITORIA.visualizado
          : ACAO_ACESSO_AUDITORIA.recusado;

    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: orgId,
        acao: acaoAuditoria,
        entidade: 'documento_versoes',
        entidadeId: dados.versaoId,
        detalhe: {
          documentoId: dados.documentoId,
          motivo: dados.motivo ?? null,
        },
      },
      agora,
    );
  });
}

/** O dossiê, dentro do tenant da sessão. `null` quando não é desta empresa. */
function dossieDoTenant(
  db: Banco,
  ctx: Contexto,
  documentoId: string,
  organizacao?: string | null,
): LinhaDossie | null {
  const linhas = repositorio(db, ctx).lista<LinhaDossie>('documentos', {
    onde: 'id = ? AND excluido_em IS NULL',
    parametros: [documentoId],
    limite: 1,
    ...(organizacao === undefined ? {} : { organizacao }),
  });
  return linhas[0] ?? null;
}

function versaoDoTenant(
  db: Banco,
  ctx: Contexto,
  documentoId: string,
  versaoId: string | null,
  organizacao?: string | null,
): VersaoDocumento | null {
  const repo = repositorio(db, ctx);
  const linhas = repo.lista<VersaoDocumento>('documento_versoes', {
    onde: versaoId ? 'documento_id = ? AND id = ?' : 'documento_id = ? AND atual = 1',
    parametros: versaoId ? [documentoId, versaoId] : [documentoId],
    limite: 1,
    ...(organizacao === undefined ? {} : { organizacao }),
  });
  return linhas[0] ?? null;
}

function tipoSensivel(db: Banco, tipoDocumentoId: string): boolean {
  const linha = db.one<{ sensivel: number }>(
    'SELECT sensivel FROM tipos_documento WHERE id = ?',
    [tipoDocumentoId],
  );
  // Tipo sumido do catálogo é tratado como sensível: o lado seguro do erro.
  return linha ? linha.sensivel === 1 : true;
}

/**
 * Permissão de leitura, considerando a sensibilidade do tipo.
 * Devolve o motivo em vez de lançar, porque toda recusa é registrada.
 */
function permissaoDeLeitura(
  db: Banco,
  ctx: Contexto,
  dossie: LinhaDossie,
): MotivoRecusaAcesso | null {
  if (!pode(ctx, 'documento.ler')) return 'sem_permissao';

  // A restrição de documento sensível é **sobre a equipe da Flex**. A seção 6.6
  // pede para "restringir dados financeiros e documentos sensíveis conforme
  // necessidade", e isso fala de quem analisa o cadastro de terceiros: suporte
  // e técnico não precisam abrir o contrato social de um interessado.
  //
  // Para a própria empresa a regra não se aplica, e aplicá-la seria absurdo:
  // `documento.sensivel.ler` só existe na área do Painel (ver o catálogo de
  // permissões), então exigi-la de todos negaria ao cliente o acesso ao
  // documento que ele mesmo enviou.
  if (
    ctx.escopo === 'FLEX' &&
    tipoSensivel(db, dossie.tipo_documento_id) &&
    !pode(ctx, 'documento.sensivel.ler')
  ) {
    return 'sem_permissao_sensivel';
  }
  return null;
}

/**
 * Emite o link assinado de uma versão. Registra a emissão e a validade.
 *
 * `versaoId` omitido significa "a versão atual" — é o caso da tela, que mostra
 * o documento de agora.
 */
export function emitirLinkDeDocumento(
  db: Banco,
  ctx: Contexto,
  entrada: { documentoId: string; versaoId?: string | null; acao: AcaoLink },
  contexto: ContextoAcesso,
  opcoes?: { organizacao?: string | null },
): ResultadoLink {
  const agora = contexto.agora ?? new Date();
  const organizacao = opcoes?.organizacao;
  const orgId = escopoDeDados(ctx, organizacao);

  const dossie = dossieDoTenant(db, ctx, entrada.documentoId, organizacao);
  if (!dossie) return { ok: false, motivo: 'nao_encontrado' };

  const impedimento = permissaoDeLeitura(db, ctx, dossie);
  if (impedimento) {
    registrarAcesso(
      db,
      ctx,
      contexto,
      {
        documentoId: dossie.id,
        versaoId: null,
        acao: 'ACESSO_RECUSADO',
        motivo: impedimento,
      },
      agora,
      organizacao,
    );
    return { ok: false, motivo: impedimento };
  }

  const versao = versaoDoTenant(db, ctx, dossie.id, entrada.versaoId ?? null, organizacao);
  if (!versao) return { ok: false, motivo: 'nao_encontrado' };

  const emitido = emitirLink(
    {
      organizationId: orgId,
      documentoId: dossie.id,
      versaoId: versao.id,
      acao: entrada.acao,
    },
    Math.floor(agora.getTime() / 1000),
  );

  registrarAcesso(
    db,
    ctx,
    contexto,
    {
      documentoId: dossie.id,
      versaoId: versao.id,
      acao: 'LINK_EMITIDO',
      linkExpiraEm: emitido.expiraEm,
    },
    agora,
    organizacao,
  );

  return { ok: true, token: emitido.token, expiraEm: emitido.expiraEm };
}

/**
 * Entrega o arquivo contra um bilhete. É o que a rota de download chama.
 *
 * Toda recusa é registrada em `documento_acessos` **e** em `audit_log`, com o
 * motivo. Registro só de acesso bem-sucedido deixaria invisível justamente a
 * tentativa que interessa investigar.
 */
export async function entregarDocumento(
  db: Banco,
  ctx: Contexto,
  token: string,
  contexto: ContextoAcesso,
  opcoes?: { organizacao?: string | null },
): Promise<ResultadoEntrega> {
  const agora = contexto.agora ?? new Date();
  const organizacao = opcoes?.organizacao;
  const orgId = escopoDeDados(ctx, organizacao);

  let bilhete;
  try {
    bilhete = verificarLink(
      token,
      { organizationId: orgId },
      Math.floor(agora.getTime() / 1000),
    );
  } catch (erro) {
    if (!(erro instanceof LinkInvalidoError)) throw erro;
    // Sem bilhete válido não há documento a que amarrar o registro em
    // `documento_acessos` (a coluna é obrigatória e tem chave estrangeira).
    // A tentativa vai para a trilha global, que é onde ela pode ser
    // investigada, com o motivo técnico separado da mensagem ao usuário.
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: orgId,
        acao: ACAO_ACESSO_AUDITORIA.recusado,
        entidade: 'documento_versoes',
        detalhe: { motivo: 'link_invalido', causa: descricaoDoMotivo(erro.motivo) },
      },
      agora,
    );
    return { ok: false, motivo: 'link_invalido' };
  }

  const dossie = dossieDoTenant(db, ctx, bilhete.documentoId, organizacao);
  if (!dossie) return { ok: false, motivo: 'nao_encontrado' };

  const impedimento = permissaoDeLeitura(db, ctx, dossie);
  if (impedimento) {
    registrarAcesso(
      db,
      ctx,
      contexto,
      {
        documentoId: dossie.id,
        versaoId: bilhete.versaoId,
        acao: 'ACESSO_RECUSADO',
        motivo: impedimento,
      },
      agora,
      organizacao,
    );
    return { ok: false, motivo: impedimento };
  }

  const versao = versaoDoTenant(db, ctx, dossie.id, bilhete.versaoId, organizacao);
  if (!versao) return { ok: false, motivo: 'nao_encontrado' };

  if (!arquivoLiberavel(versao.antivirus_status as never)) {
    registrarAcesso(
      db,
      ctx,
      contexto,
      {
        documentoId: dossie.id,
        versaoId: versao.id,
        acao: 'ACESSO_RECUSADO',
        motivo: `arquivo_nao_liberado:${versao.antivirus_status}`,
      },
      agora,
      organizacao,
    );
    return { ok: false, motivo: 'arquivo_nao_liberado' };
  }

  const armazenamento = contexto.armazenamento ?? portaArmazenamento();
  let lido;
  try {
    lido = await armazenamento.ler(versao.storage_chave);
  } catch (erro) {
    // A falha fica na trilha com a causa técnica: é o que separa "o arquivo
    // sumiu do armazenamento" de "alguém tentou abrir o que não podia".
    registrarAcesso(
      db,
      ctx,
      contexto,
      {
        documentoId: dossie.id,
        versaoId: versao.id,
        acao: 'ACESSO_RECUSADO',
        motivo: `arquivo_indisponivel:${erro instanceof Error ? erro.name : 'desconhecido'}`,
      },
      agora,
      organizacao,
    );
    return { ok: false, motivo: 'arquivo_indisponivel' };
  }

  registrarAcesso(
    db,
    ctx,
    contexto,
    {
      documentoId: dossie.id,
      versaoId: versao.id,
      acao: bilhete.acao === 'DOWNLOAD' ? 'DOWNLOAD' : 'VISUALIZACAO',
    },
    agora,
    organizacao,
  );

  return {
    ok: true,
    conteudo: lido.conteudo,
    nomeOriginal: versao.nome_original,
    // O tipo vem do banco, não do armazenamento: é o tipo que foi conferido
    // por assinatura no envio.
    tipoMime: versao.tipo_mime,
    tamanhoBytes: versao.tamanho_bytes,
  };
}

export type LinhaAcesso = {
  id: string;
  documento_id: string;
  versao_id: string | null;
  acao: AcaoAcesso;
  user_id: string | null;
  user_email: string | null;
  area: string;
  origem_ip: string | null;
  motivo: string | null;
  ocorrido_em: string;
};

/** Histórico de acesso de um documento, do mais recente para o mais antigo. */
export function acessosDoDocumento(
  db: Banco,
  ctx: Contexto,
  documentoId: string,
  opcoes?: { limite?: number; organizacao?: string | null },
): LinhaAcesso[] {
  // A trilha diz quem abriu o quê e de qual IP: quem lê o documento lê o
  // histórico dele, e ninguém mais. Guarda própria (D-250).
  exigirPermissao(ctx, 'documento.ler');
  return repositorio(db, ctx).lista<LinhaAcesso>('documento_acessos', {
    onde: 'documento_id = ?',
    parametros: [documentoId],
    ordem: { coluna: 'ocorrido_em', direcao: 'desc' },
    limite: opcoes?.limite ?? 100,
    ...(opcoes?.organizacao === undefined ? {} : { organizacao: opcoes.organizacao }),
  });
}

/**
 * De qual empresa é este dossiê? Pergunta que só a equipe da Flex faz.
 *
 * É o espelho de `organizacaoDoLead`: a requisição traz o id do documento, e a
 * organização sai do banco. Por isso a leitura é crua e não passa pelo
 * repositório — justamente porque não há tenant resolvido ainda; é ela que o
 * resolve. A guarda é o escopo: sessão de cliente nunca chega aqui, e se
 * chegasse receberia `null` em vez de um caminho de travessia, porque para ela
 * a organização é a da sessão e nada mais.
 *
 * Dossiê excluído continua respondendo: a decisão que ele teve é histórico, e a
 * recusa de abrir vem depois, de quem confere `excluido_em`.
 */
export function organizacaoDoDocumento(
  db: Banco,
  ctx: Contexto,
  documentoId: string,
): string | null {
  // Guarda própria, como na gêmea `organizacaoDoLead` (D-250): escopo **e**
  // permissão. Recortar por área não é conferir permissão — TECNICO entra pelo
  // Painel e não tem `documento.ler`.
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'documento.ler');
  if (typeof documentoId !== 'string' || documentoId === '') return null;
  // Sem `organization_id` no WHERE, e é a única exceção honesta a D-252: esta
  // consulta **resolve** o tenant a partir do id do documento, e repetir o
  // filtro exigiria já saber a resposta. O que a sustenta é a guarda acima: só
  // a equipe da Flex, que atravessa organizações por desenho, chega aqui, e
  // quem usa o valor devolvido é quem confere o recorte.
  const linha = db.one<{ organization_id: string }>(
    'SELECT organization_id FROM documentos WHERE id = ?',
    [documentoId],
  );
  return linha?.organization_id ?? null;
}

/** Mensagem para a tela. Recusa de link não diz qual barreira recusou. */
export function mensagemRecusaAcesso(motivo: MotivoRecusaAcesso): string {
  switch (motivo) {
    case 'link_invalido':
      return 'Este link não é mais válido. Volte à lista e abra o documento de novo.';
    case 'sem_permissao':
      return 'Seu perfil não pode ver documentos.';
    case 'sem_permissao_sensivel':
      return 'Este documento é restrito e seu perfil não pode abri-lo.';
    case 'nao_encontrado':
      return 'Documento não encontrado.';
    case 'arquivo_nao_liberado':
      return 'O arquivo está indisponível por verificação de segurança.';
    case 'arquivo_indisponivel':
      return 'O arquivo está registrado, mas não foi possível lê-lo agora. Avise a equipe Flex.';
  }
}

/**
 * O aviso que a ficha do interessado mostra quando a rota do arquivo recusa a
 * abertura e devolve `?aviso=`.
 *
 * O valor vem da URL, logo vem de quem quiser: a tradução é feita **aqui**, com
 * `switch` sobre o motivo conhecido, e não por índice em objeto literal na
 * tela. `MAPA[valor] ?? padrao` alcançaria a cadeia de protótipos, e
 * `?aviso=__proto__` devolveria objeto onde o tipo promete texto — objeto como
 * filho de React derruba o render da ficha inteira (tarefa 7.14, D-405).
 * Motivo desconhecido não vira aviso: é link velho ou URL mexida à mão, não
 * fato sobre o arquivo.
 */
export function avisoDeAberturaDoPainel(bruto: string | string[] | undefined): string | null {
  const valor = Array.isArray(bruto) ? bruto[0] : bruto;
  if (typeof valor !== 'string' || !eMotivoRecusaAcesso(valor)) return null;
  switch (valor) {
    case 'link_invalido':
      return 'O link do arquivo expirou. Abra o documento de novo.';
    case 'sem_permissao':
      return 'Seu perfil não pode abrir documentos.';
    case 'sem_permissao_sensivel':
      return (
        'Este documento é de tipo restrito e seu perfil não pode abri-lo. A tentativa ficou ' +
        'registrada.'
      );
    case 'nao_encontrado':
      return 'Não encontramos este arquivo.';
    case 'arquivo_nao_liberado':
      return (
        'O arquivo não foi entregue por verificação de segurança: a varredura antivírus não o ' +
        'liberou.'
      );
    case 'arquivo_indisponivel':
      return (
        'O arquivo está registrado no cadastro, mas não foi possível lê-lo no armazenamento. A ' +
        'falha ficou na trilha de acesso — avise quem cuida da infraestrutura antes de cobrar o ' +
        'reenvio.'
      );
  }
}
