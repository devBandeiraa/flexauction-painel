/**
 * Anexo de chamado: validação, armazenamento privado e link assinado
 * (seção 5.8, "responder e anexar evidências"; seção 8).
 *
 * ---------------------------------------------------------------------------
 * Por que não é um dossiê de documento
 * ---------------------------------------------------------------------------
 * `lib/documentos/**` responde por **exigência documental**: catálogo de tipos,
 * versionamento, análise, decisão, pendência e prazo. Print de tela anexado a
 * um chamado não é nada disso — ele não tem tipo no catálogo, não é analisado,
 * não vira versão e não bloqueia admissão. Forçá-lo no dossiê criaria tipo de
 * documento falso ("Anexo de chamado") e documentos sem decisão possível na
 * fila de análise da equipe.
 *
 * O que é reaproveitado é tudo o que a regra do projeto exige, e nada é
 * reescrito:
 *
 *   * `validarArquivo` de `lib/documentos/arquivo.ts` — formato declarado,
 *     extensão e **assinatura do conteúdo**, as três conferências;
 *   * `varrerArquivo` da porta de antivírus — arquivo infectado não é gravado;
 *   * `portaArmazenamento()` — armazenamento privado que não devolve URL;
 *   * `emitirLink` e `verificarLink` de `lib/documentos/link-assinado.ts` — o
 *     mesmo bilhete assinado, de validade curta e amarrado à organização.
 *
 * No bilhete, `documentoId` carrega o id do chamado e `versaoId` o id do anexo.
 * Os campos são opacos para o assinador, e a amarração que importa — mesma
 * organização, mesmo chamado, mesma ação — continua valendo. É de propósito que
 * o bilhete do chamado e o do dossiê sejam indistinguíveis na assinatura: quem
 * apresenta um deles ainda precisa da sessão certa, e cada rota só aceita o id
 * que ela mesma sabe consultar.
 *
 * ---------------------------------------------------------------------------
 * Guarda
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252): `suporte.ler`
 * para abrir, `ticket.abrir` (Central) ou `suporte.responder` (Painel) para
 * gravar, e o recorte por empresa em toda consulta. Nome de arquivo e bytes não
 * saem daqui sem isso.
 */
import { registrarEvento } from '../auditoria.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { novoId } from '../dominio/id.ts';
import { dataHoraBR, tamanhoLegivel } from '../dominio/formato.ts';
import { arquivoLiberavel } from '../dominio/documentos.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { varrerArquivo } from '../integracoes/antivirus/index.ts';
import {
  portaArmazenamento,
  extensaoDoMime,
  validarChave,
  type PortaArmazenamento,
} from '../integracoes/armazenamento/index.ts';
import {
  validarArquivo,
  mensagemRecusaArquivo,
  type ArquivoRecebido,
  type MotivoRecusaArquivo,
} from '../documentos/arquivo.ts';
import { emitirLink, verificarLink, type ConteudoLink } from '../documentos/link-assinado.ts';
import { VISIBILIDADE_DO_CLIENTE, type LadoMensagem, type Visibilidade } from './estados.ts';
import { MAX_ANEXOS_POR_ENVIO, type AnexoVisivel, type Escrita } from './chamado-tipos.ts';

export { MAX_ANEXOS_POR_ENVIO } from './chamado-tipos.ts';
export type { AnexoVisivel } from './chamado-tipos.ts';

/**
 * Chave do objeto no armazenamento.
 *
 * Só ids opacos e a extensão derivada do MIME — o nome que a pessoa enviou não
 * participa, pela mesma razão de `chaveDaVersao`: nome de arquivo vindo do
 * navegador é entrada hostil. O prefixo é `chamados/`, separado de
 * `documentos/`, para que uma política de retenção futura trate os dois
 * conjuntos por caminho.
 */
export function chaveDoAnexo(entrada: {
  organizationId: string;
  ticketId: string;
  anexoId: string;
  tipoMime: string;
}): string {
  const chave = [
    'organizacoes',
    entrada.organizationId.toLowerCase(),
    'chamados',
    entrada.ticketId.toLowerCase(),
    `${entrada.anexoId.toLowerCase()}.${extensaoDoMime(entrada.tipoMime)}`,
  ].join('/');
  validarChave(chave);
  return chave;
}

export type MotivoRecusaAnexo = MotivoRecusaArquivo | 'infectado' | 'anexos_demais';

export type AnexoPreparado = {
  id: string;
  chave: string;
  nomeOriginal: string;
  tipoMime: string;
  tamanhoBytes: number;
  sha256: string;
};

export type ResultadoPreparo =
  | { ok: true; anexos: AnexoPreparado[] }
  | { ok: false; motivo: MotivoRecusaAnexo; detalhe?: string };

/**
 * Valida, varre e grava os arquivos **antes** da transação que registra o
 * chamado ou a mensagem.
 *
 * Nesta ordem porque objeto órfão no armazenamento é lixo a recolher, enquanto
 * linha de banco apontando para objeto que não existe é anexo que a tela
 * promete e a rota não entrega. É a mesma ordem de `lib/documentos/upload.ts`.
 *
 * Os ids nascem aqui, fora da transação, para que a chave seja conhecida antes
 * da gravação — e porque id aleatório não depende de leitura nenhuma.
 */
export async function prepararAnexos(
  recebidos: readonly ArquivoRecebido[],
  destino: { organizationId: string; ticketId: string },
  opcoes?: { armazenamento?: PortaArmazenamento },
): Promise<ResultadoPreparo> {
  if (recebidos.length > MAX_ANEXOS_POR_ENVIO) {
    return { ok: false, motivo: 'anexos_demais', detalhe: String(MAX_ANEXOS_POR_ENVIO) };
  }

  const armazenamento = opcoes?.armazenamento ?? portaArmazenamento();
  const anexos: AnexoPreparado[] = [];

  for (const recebido of recebidos) {
    const validado = validarArquivo(recebido);
    if (!validado.ok) return { ok: false, motivo: validado.motivo, detalhe: validado.detalhe };

    const { nomeOriginal, tipoMime, tamanhoBytes, sha256 } = validado.arquivo;

    // Arquivo infectado não vira linha nem objeto. Varredura inconclusiva
    // (`ERRO`, `NAO_VERIFICADO`) passa, como no dossiê: sem fornecedor
    // contratado, recusar tudo deixaria o cliente sem anexar evidência.
    const varredura = await varrerArquivo({
      conteudo: recebido.conteudo,
      nomeOriginal,
      tipoMime,
      sha256,
    });
    if (!arquivoLiberavel(varredura.status)) {
      return { ok: false, motivo: 'infectado', detalhe: varredura.detalhe ?? undefined };
    }

    const id = novoId('tax');
    const chave = chaveDoAnexo({
      organizationId: destino.organizationId,
      ticketId: destino.ticketId,
      anexoId: id,
      tipoMime,
    });

    await armazenamento.gravar({ chave, conteudo: recebido.conteudo, tipoMime });

    anexos.push({ id, chave, nomeOriginal, tipoMime, tamanhoBytes, sha256 });
  }

  return { ok: true, anexos };
}

/**
 * Grava as linhas dos anexos. Chamada **dentro** da transação do chamado ou da
 * mensagem, para que o anexo e o que ele documenta entrem ou não entrem juntos.
 */
export function registrarAnexos(
  db: Banco,
  anexos: readonly AnexoPreparado[],
  destino: {
    organizationId: string;
    ticketId: string;
    mensagemId: string | null;
    userId: string;
    lado: LadoMensagem;
    visibilidade: Visibilidade;
  },
  agora: Date,
): void {
  const iso = agora.toISOString();
  for (const anexo of anexos) {
    db.run(
      `INSERT INTO ticket_anexos
         (id, organization_id, ticket_id, mensagem_id, chave_armazenamento, nome_original,
          tipo_mime, tamanho_bytes, sha256, enviado_por_user_id, lado, visibilidade, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        anexo.id,
        destino.organizationId,
        destino.ticketId,
        destino.mensagemId,
        anexo.chave,
        anexo.nomeOriginal,
        anexo.tipoMime,
        anexo.tamanhoBytes,
        anexo.sha256,
        destino.userId,
        destino.lado,
        destino.visibilidade,
        iso,
      ],
    );
  }
}

/** Linha bruta de anexo, como a consulta a devolve. */
/** Linha bruta de anexo, como a consulta a devolve. */
type LinhaAnexo = {
  id: string;
  ticket_id: string;
  mensagem_id: string | null;
  nome_original: string;
  tipo_mime: string;
  tamanho_bytes: number;
  chave_armazenamento: string;
  lado: string;
  visibilidade: string;
  criado_em: string;
};

/**
 * O `FROM` de toda leitura de anexo, com a junção que confere a visibilidade na
 * fonte.
 *
 * `ticket_anexos.visibilidade` é cópia da visibilidade da mensagem-mãe, posta
 * para a leitura não precisar de junção. A cópia é cobrada pelo gatilho
 * `trg_ticket_anexos_visibilidade_coerente` (104) — mas gatilho só vale do dia
 * em que entrou, e linha já gravada torta continuaria saindo. Por isso a
 * consulta **também** junta: anexo pendurado numa mensagem interna só é
 * público para o cliente se as duas colunas disserem o mesmo.
 *
 * Anexo da abertura (`mensagem_id IS NULL`) não tem mãe e vale pela própria
 * coluna.
 */
const FROM_ANEXO = `
  FROM ticket_anexos a
  LEFT JOIN ticket_mensagens m
    ON m.id = a.mensagem_id AND m.organization_id = a.organization_id
`;

const COLUNAS_ANEXO = `a.id, a.ticket_id, a.mensagem_id, a.nome_original, a.tipo_mime,
         a.tamanho_bytes, a.chave_armazenamento, a.lado, a.visibilidade, a.criado_em`;

/**
 * Monta o `WHERE` da leitura de anexo.
 *
 * `incluirInternos` é **falso por padrão**, e a Central nunca o liga: o anexo
 * de um comentário interno é da equipe. O padrão restritivo é o que faz com que
 * uma chamada nova, escrita sem pensar nisso, erre para o lado seguro.
 */
function ondeAnexo(
  orgId: string,
  ticketId: string,
  opcoes: { anexoId?: string; incluirInternos?: boolean },
): { onde: string; parametros: Parametro[] } {
  const parametros: Parametro[] = [orgId, ticketId];
  let onde = 'a.organization_id = ? AND a.ticket_id = ?';

  if (opcoes.anexoId) {
    onde += ' AND a.id = ?';
    parametros.push(opcoes.anexoId);
  }

  if (opcoes.incluirInternos !== true) {
    onde += ' AND a.visibilidade = ? AND (a.mensagem_id IS NULL OR m.visibilidade = ?)';
    parametros.push(VISIBILIDADE_DO_CLIENTE, VISIBILIDADE_DO_CLIENTE);
  }

  return { onde, parametros };
}

function visivel(linha: LinhaAnexo): AnexoVisivel {
  return {
    id: String(linha.id),
    mensagemId: linha.mensagem_id === null ? null : String(linha.mensagem_id),
    nome: String(linha.nome_original),
    tamanho: tamanhoLegivel(Number(linha.tamanho_bytes)),
    quando: dataHoraBR(String(linha.criado_em)),
    daFlex: linha.lado === 'FLEX',
    interno: linha.visibilidade !== VISIBILIDADE_DO_CLIENTE,
  };
}

/** Anexos de um chamado, na ordem em que foram enviados. */
export function anexosDoChamado(
  db: Banco,
  ctx: Contexto,
  ticketId: string,
  opcoes?: { incluirInternos?: boolean; organizacao?: string | null },
): AnexoVisivel[] {
  exigirPermissao(ctx, 'suporte.ler');

  const repo = repositorio(db, ctx);
  const orgId = repo.organizacaoDe(opcoes?.organizacao);
  const { onde, parametros } = ondeAnexo(orgId, ticketId, {
    incluirInternos: opcoes?.incluirInternos,
  });

  const linhas = repo.consultaCrua<LinhaAnexo>(
    `SELECT ${COLUNAS_ANEXO}${FROM_ANEXO} WHERE ${onde} ORDER BY a.criado_em, a.id`,
    parametros,
    { tabela: 'ticket_anexos', organizacao: opcoes?.organizacao },
  );

  return linhas.map(visivel);
}

export type MotivoRecusaAbertura =
  | 'link_invalido'
  | 'sem_permissao'
  | 'nao_encontrado'
  | 'arquivo_indisponivel';

export class AnexoNaoEntregueError extends Error {
  readonly motivo: MotivoRecusaAbertura;
  readonly status = 403;
  constructor(motivo: MotivoRecusaAbertura) {
    // Mensagem única para quem vê a tela. O motivo fica na trilha e no log:
    // dizer "assinatura inválida" a quem sonda é ensinar o que ajustar.
    super('Não foi possível abrir este anexo.');
    this.name = 'AnexoNaoEntregueError';
    this.motivo = motivo;
  }
}

export function mensagemRecusaAnexo(motivo: MotivoRecusaAbertura): string {
  switch (motivo) {
    case 'link_invalido':
      return 'O link do anexo expirou. Abra o chamado de novo e clique no arquivo.';
    case 'sem_permissao':
      return 'O seu perfil não abre anexo de chamado.';
    case 'nao_encontrado':
      return 'Esse anexo não existe neste chamado.';
    case 'arquivo_indisponivel':
      return 'O arquivo não está disponível agora. Tente de novo em instantes.';
  }
}

/**
 * Ações que a trilha registra sobre o anexo.
 *
 * Elas existem pelo mesmo motivo de `documento_acessos` no dossiê (D-256,
 * seções 4.4, 6.10 e 8): byte de arquivo de cliente — print de fatura,
 * contracheque, documento — não sai do servidor sem registro de quem o abriu, e
 * tentativa recusada é fato que quem audita precisa ver. A diferença é que aqui
 * não há tabela própria de acessos: o registro é a trilha, que já responde
 * "quem, quando, de onde".
 */
export const ACAO_ANEXO = {
  linkEmitido: 'ticket.anexo.link_emitido',
  entregue: 'ticket.anexo.entregue',
  recusado: 'ticket.anexo.recusado',
} as const;

const ENTIDADE_ANEXO = 'ticket_anexo';

/** Registra a recusa e lança. Um lugar só: recusa sem trilha é recusa invisível. */
function recusar(
  db: Banco,
  motivo: MotivoRecusaAbertura,
  contexto: {
    escrita: Escrita;
    organizationId: string;
    ticketId: string | null;
    anexoId: string | null;
    agora: Date;
  },
): never {
  registrarEvento(
    db,
    {
      ...contexto.escrita,
      organizationId: contexto.organizationId,
      acao: ACAO_ANEXO.recusado,
      entidade: ENTIDADE_ANEXO,
      entidadeId: contexto.anexoId,
      detalhe: { motivo, chamado: contexto.ticketId },
    },
    contexto.agora,
  );
  throw new AnexoNaoEntregueError(motivo);
}

/**
 * Passo 1: emite o bilhete.
 *
 * Confere a permissão, confere o anexo **contra a organização da sessão** e só
 * então assina. A consulta é por id do anexo mais organização mais chamado: id
 * trocado à mão na URL não acha linha de outra empresa.
 *
 * A emissão entra na trilha, e a recusa também. São fatos diferentes de "o
 * arquivo foi entregue", e quem audita precisa dos três.
 */
export function emitirLinkDeAnexo(
  db: Banco,
  ctx: Contexto,
  pedido: { anexoId: string; ticketId: string },
  escrita: Escrita,
  opcoes?: {
    incluirInternos?: boolean;
    organizacao?: string | null;
    agoraSegundos?: number;
    agora?: Date;
  },
): { token: string; expiraEm: string } {
  exigirPermissao(ctx, 'suporte.ler');

  const repo = repositorio(db, ctx);
  const orgId = repo.organizacaoDe(opcoes?.organizacao);
  const agora = opcoes?.agora ?? new Date();
  const trilha = {
    escrita,
    organizationId: orgId,
    ticketId: pedido.ticketId,
    anexoId: pedido.anexoId,
    agora,
  };

  const { onde, parametros } = ondeAnexo(orgId, pedido.ticketId, {
    anexoId: pedido.anexoId,
    incluirInternos: opcoes?.incluirInternos,
  });

  const linha = repo.consultaCrua<{ id: string }>(
    `SELECT a.id${FROM_ANEXO} WHERE ${onde}`,
    parametros,
    { tabela: 'ticket_anexos', organizacao: opcoes?.organizacao },
  )[0];
  if (!linha) recusar(db, 'nao_encontrado', trilha);

  const emitido = emitirLink(
    {
      organizationId: orgId,
      documentoId: pedido.ticketId,
      versaoId: pedido.anexoId,
      acao: 'VISUALIZACAO',
    },
    opcoes?.agoraSegundos,
  );

  registrarEvento(
    db,
    {
      ...escrita,
      organizationId: orgId,
      acao: ACAO_ANEXO.linkEmitido,
      entidade: ENTIDADE_ANEXO,
      entidadeId: pedido.anexoId,
      detalhe: { chamado: pedido.ticketId, expiraEm: emitido.expiraEm },
    },
    agora,
  );

  return { token: emitido.token, expiraEm: emitido.expiraEm };
}

export type AnexoEntregue = {
  nome: string;
  tipoMime: string;
  conteudo: Uint8Array;
};

/**
 * Passo 2: entrega os bytes.
 *
 * O bilhete é conferido primeiro (assinatura, expiração, organização), e só
 * depois o banco é consultado — com a organização que veio **do bilhete
 * conferido contra a sessão**, nunca da URL. A sessão continua sendo exigida
 * pela rota: o bilhete não é credencial.
 *
 * A entrega é registrada **antes** de ler o arquivo do armazenamento, porque é
 * a autorização que importa para quem audita: a partir daqui os bytes estão
 * liberados para aquela sessão, e uma falha de leitura depois disso não
 * desfaz o fato.
 */
export async function entregarAnexo(
  db: Banco,
  ctx: Contexto,
  token: string,
  escrita: Escrita,
  opcoes?: {
    incluirInternos?: boolean;
    organizacao?: string | null;
    armazenamento?: PortaArmazenamento;
    agoraSegundos?: number;
    agora?: Date;
  },
): Promise<AnexoEntregue> {
  exigirPermissao(ctx, 'suporte.ler');

  const repo = repositorio(db, ctx);
  const orgId = repo.organizacaoDe(opcoes?.organizacao);
  const agora = opcoes?.agora ?? new Date();

  let conteudoDoLink: ConteudoLink;
  try {
    conteudoDoLink = verificarLink(
      token,
      { organizationId: orgId, acao: 'VISUALIZACAO' },
      opcoes?.agoraSegundos,
    );
  } catch {
    recusar(db, 'link_invalido', {
      escrita,
      organizationId: orgId,
      ticketId: null,
      anexoId: null,
      agora,
    });
  }

  const trilha = {
    escrita,
    organizationId: orgId,
    ticketId: conteudoDoLink.documentoId,
    anexoId: conteudoDoLink.versaoId,
    agora,
  };

  const { onde, parametros } = ondeAnexo(orgId, conteudoDoLink.documentoId, {
    anexoId: conteudoDoLink.versaoId,
    incluirInternos: opcoes?.incluirInternos,
  });

  const linha = repo.consultaCrua<LinhaAnexo>(
    `SELECT ${COLUNAS_ANEXO}${FROM_ANEXO} WHERE ${onde}`,
    parametros,
    { tabela: 'ticket_anexos', organizacao: opcoes?.organizacao },
  )[0];
  if (!linha) recusar(db, 'nao_encontrado', trilha);

  registrarEvento(
    db,
    {
      ...escrita,
      organizationId: orgId,
      acao: ACAO_ANEXO.entregue,
      entidade: ENTIDADE_ANEXO,
      entidadeId: String(linha.id),
      detalhe: {
        chamado: String(linha.ticket_id),
        arquivo: String(linha.nome_original),
        tamanhoBytes: Number(linha.tamanho_bytes),
      },
    },
    agora,
  );

  const armazenamento = opcoes?.armazenamento ?? portaArmazenamento();
  try {
    const lido = await armazenamento.ler(String(linha.chave_armazenamento));
    return {
      nome: String(linha.nome_original),
      tipoMime: String(linha.tipo_mime),
      conteudo: lido.conteudo,
    };
  } catch {
    recusar(db, 'arquivo_indisponivel', trilha);
  }
}


/** Mensagem para a tela, do motivo de recusa do arquivo. */
export function mensagemRecusaEnvio(motivo: MotivoRecusaAnexo, detalhe?: string): string {
  if (motivo === 'infectado') {
    return 'A varredura de vírus barrou esse arquivo. Confira o arquivo e envie outro.';
  }
  if (motivo === 'anexos_demais') {
    return `Envie no máximo ${detalhe ?? MAX_ANEXOS_POR_ENVIO} arquivos por mensagem.`;
  }
  return mensagemRecusaArquivo(motivo, detalhe);
}
