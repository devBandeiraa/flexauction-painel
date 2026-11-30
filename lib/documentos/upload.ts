/**
 * Envio de documento: dossiê, versionamento, varredura e metadados
 * (seção 4.4; a análise é da fase 3, tarefa 3.6).
 *
 * O caminho de um arquivo que chega:
 *
 *   1. **permissão e tenant.** `documento.enviar` no contexto, e a organização
 *      vem da sessão. Nenhum id de organização vem da requisição;
 *   2. **o catálogo manda no formato.** Formatos aceitos e teto de tamanho são
 *      lidos de `tipos_documento`, não fixados aqui: a seção 4.4 pede lista
 *      configurável, e tipo inativo não aceita envio;
 *   3. **o arquivo é validado** por tipo declarado, extensão e assinatura de
 *      conteúdo (`arquivo.ts`);
 *   4. **a varredura roda antes de qualquer gravação no banco.** Arquivo
 *      infectado não vira versão nem objeto no armazenamento: ele é recusado, e
 *      a recusa fica na trilha;
 *   5. **grava no armazenamento, depois no banco.** Nesta ordem porque objeto
 *      órfão no armazenamento é lixo a recolher, enquanto linha de banco
 *      apontando para objeto que não existe é documento que a tela promete e
 *      não entrega;
 *   6. **a versão anterior é rebaixada na mesma transação** que insere a nova.
 *      O índice único parcial do schema garante uma só versão atual, então uma
 *      transação pela metade falha em voz alta em vez de divergir.
 *
 * Substituir documento recusado é **versão nova**, nunca sobrescrita: a seção 7
 * manda manter histórico e justificativa, e o motivo da recusa vive na versão
 * que foi recusada.
 */
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { repositorio } from '../db/repositorio.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { pode, exigirPermissao } from '../auth/rbac.ts';
import {
  portaArmazenamento,
  chaveDaVersaoPorId,
  type PortaArmazenamento,
} from '../integracoes/armazenamento/index.ts';
import { portaAntivirus, type PortaAntivirus } from '../integracoes/antivirus/index.ts';
import {
  decisaoDoBanco,
  formatosDeJson,
  statusDoDocumento,
  type StatusDocumento,
} from '../dominio/documentos.ts';
import {
  validarArquivo,
  mensagemRecusaArquivo,
  type ArquivoRecebido,
  type MotivoRecusaArquivo,
} from './arquivo.ts';

export const ACAO_DOCUMENTO = {
  enviado: 'documento.enviado',
  recusadoNoEnvio: 'documento.envio_recusado',
} as const;

export type MotivoRecusaEnvio =
  | MotivoRecusaArquivo
  | 'sem_permissao'
  | 'tipo_desconhecido'
  | 'tipo_inativo'
  | 'titulo_obrigatorio'
  | 'titulo_nao_aceito'
  /**
   * O dossiê que a tela mandou substituir não existe nesta empresa, já foi
   * excluído, ou é de outro tipo. Separado de `tipo_desconhecido` porque o que
   * se faz é outro: aqui a lista da tela está velha, e recarregá-la resolve.
   */
  | 'dossie_desconhecido'
  | 'infectado';

export type ContextoEnvio = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
  /** Portas injetáveis: o teste troca sem mexer em variável de ambiente. */
  armazenamento?: PortaArmazenamento;
  antivirus?: PortaAntivirus;
};

export type TipoDocumento = {
  id: string;
  chave: string;
  nome: string;
  obrigatoriedade: string;
  escopo: string;
  formatos_mime: string;
  tamanho_maximo_bytes: number | null;
  /**
   * Prazo de validade do documento, em meses (migração `108`). Nulo é "não
   * vence", e é o que a automação `documento.validade` lê.
   */
  validade_meses?: number | null;
  sensivel: number;
  multiplos: number;
  ordem: number;
  ativo: number;
  condicao: string | null;
  descricao: string | null;
  /** Quem configurou o tipo pela última vez, e quando (tarefas 3.7 e 3.7b). */
  atualizado_em: string;
  atualizado_por_user_id: string | null;
};

export type VersaoDocumento = {
  id: string;
  documento_id: string;
  numero: number;
  atual: number;
  nome_original: string;
  tipo_mime: string;
  tamanho_bytes: number;
  sha256: string;
  storage_chave: string;
  storage_adaptador: string;
  antivirus_status: string;
  antivirus_verificado_em: string | null;
  antivirus_detalhe: string | null;
  enviado_em: string;
  enviado_por_user_id: string | null;
  enviado_por_email: string;
  enviado_por_area: string;
  decisao: string | null;
  decidido_em: string | null;
  decidido_por_user_id: string | null;
  motivo: string | null;
  nota_interna: string | null;
};

export type ResultadoEnvio =
  | { ok: true; documentoId: string; versaoId: string; numero: number; status: StatusDocumento }
  | { ok: false; motivo: MotivoRecusaEnvio; detalhe?: string };

/** Catálogo de tipos exigidos. Tabela sem tenant: a lista é a mesma para todos. */
export function tiposDeDocumento(db: Banco, opcoes?: { incluirInativos?: boolean }): TipoDocumento[] {
  const onde = opcoes?.incluirInativos ? '1 = 1' : 'ativo = 1';
  return db.query<TipoDocumento>(
    `SELECT * FROM tipos_documento WHERE ${onde} ORDER BY ordem, nome`,
  );
}

export function tipoPorChave(db: Banco, chave: string): TipoDocumento | null {
  return (
    db.one<TipoDocumento>('SELECT * FROM tipos_documento WHERE chave = ?', [chave]) ?? null
  );
}

function formatosDoTipo(tipo: TipoDocumento): string[] {
  return formatosDeJson(tipo.formatos_mime);
}

type LinhaDocumento = {
  id: string;
  organization_id: string;
  lead_id: string | null;
  tipo_documento_id: string;
  titulo: string | null;
  criado_em: string;
  atualizado_em: string;
  excluido_em: string | null;
};

/**
 * Dossiês da organização, com a versão atual de cada um.
 *
 * `organizacao` é omitida pela Central, que a tem na sessão, e obrigatória
 * quando quem lê é a equipe da Flex — `escopoDeDados` recusa travessia sem
 * organização explícita. Um leitor só, usado pelas duas áreas: dois leitores
 * seriam duas noções de "qual é a versão atual".
 */
export function documentosDaOrganizacao(
  db: Banco,
  ctx: Contexto,
  opcoes?: { organizacao?: string | null; lead?: string | null },
): Array<{ documento: LinhaDocumento; versaoAtual: VersaoDocumento | null; status: StatusDocumento }> {
  // Guarda própria (D-250): esta leitura entrega o nome de arquivo e a decisão
  // de todo dossiê da empresa, e tem quatro chamadores nas duas áreas.
  // 'documento.ler' é de área AMBAS, então serve ao Painel e à Central.
  exigirPermissao(ctx, 'documento.ler');
  const repo = repositorio(db, ctx);
  const alcance =
    opcoes?.organizacao === undefined ? {} : { organizacao: opcoes.organizacao };
  // Recorte por cadastro, quando quem lê fala de um cadastro. Uma empresa pode
  // ter mais de um lead ao longo do tempo — `idx_leads_org_aberto` garante só
  // que haja um **aberto** —, e sem este filtro a ficha de um cadastro novo
  // mostraria o documento aprovado do cadastro perdido no ano passado, com a
  // exigência obrigatória parecendo cumprida. `lead_id IS NULL` entra junto
  // porque é o dossiê que nasceu sem cadastro aberto (`enviarDocumento` grava
  // nulo nesse caso): ele é da empresa, e esconder arquivo enviado seria pior
  // que mostrá-lo no cadastro em aberto.
  const dossies = repo.lista<LinhaDocumento>('documentos', {
    onde:
      opcoes?.lead === undefined || opcoes.lead === null
        ? 'excluido_em IS NULL'
        : 'excluido_em IS NULL AND (lead_id = ? OR lead_id IS NULL)',
    ...(opcoes?.lead === undefined || opcoes.lead === null
      ? {}
      : { parametros: [opcoes.lead] }),
    ordem: { coluna: 'criado_em', direcao: 'asc' },
    ...alcance,
  });
  return dossies.map((documento) => {
    const versoes = repo.lista<VersaoDocumento>('documento_versoes', {
      onde: 'documento_id = ? AND atual = 1',
      parametros: [documento.id],
      limite: 1,
      ...alcance,
    });
    const versaoAtual = versoes[0] ?? null;
    return {
      documento,
      versaoAtual,
      status: statusDoDocumento(
        versaoAtual ? { decisao: decisaoDoBanco(versaoAtual.decisao) } : null,
      ),
    };
  });
}

/** Versões de um dossiê, da mais recente para a mais antiga. */
export function versoesDoDocumento(
  db: Banco,
  ctx: Contexto,
  documentoId: string,
  opcoes?: { organizacao?: string | null },
): VersaoDocumento[] {
  exigirPermissao(ctx, 'documento.ler');
  return repositorio(db, ctx).lista<VersaoDocumento>('documento_versoes', {
    onde: 'documento_id = ?',
    parametros: [documentoId],
    ordem: { coluna: 'numero', direcao: 'desc' },
    ...(opcoes?.organizacao === undefined ? {} : { organizacao: opcoes.organizacao }),
  });
}

/**
 * Dossiê que o reenvio continua — ou nada, e então nasce um dossiê novo.
 *
 * A procura é a **mesma** que a leitura faz (`documentosDaOrganizacao`), e
 * precisa ser: o que a tela mostra é o que o reenvio tem de continuar. As duas
 * revisões da 3.24 mediram as duas assimetrias possíveis — procurar largo
 * demais escondia o arquivo novo atrás do dossiê do cadastro fechado (D-262);
 * procurar estreito demais criava um segundo dossiê do mesmo tipo ao lado do
 * dossiê sem cadastro, dois "Cartão CNPJ" indistinguíveis na mesma tela
 * (D-263).
 *
 * A ordem da procura é a precedência:
 *   1. o dossiê **deste** cadastro, se existe;
 *   2. o dossiê **sem** cadastro, que é adotado em vez de duplicado — é o
 *      arquivo que a empresa entregou antes de este cadastro abrir;
 *   3. sem cadastro aberto, o dossiê mais recente daquele tipo, de qualquer
 *      cadastro: é o que a tela mostra quando não há recorte.
 *
 * Quando a tela **nomeia** o dossiê (`documentoId`), a procura nem acontece:
 * ver `dossiePedido`. Esta função é o caminho de quem só diz o tipo.
 */
function dossieExistente(
  db: Banco,
  ctx: Contexto,
  tipoId: string,
  titulo: string | null,
  lead: string | null,
): LinhaDocumento | null {
  const repo = repositorio(db, ctx);
  const porTitulo = titulo === null ? 'titulo IS NULL' : 'titulo = ?';
  const doTitulo = titulo === null ? [] : [titulo];
  const buscar = (porLead: string | null, doLead: string[]): LinhaDocumento | null => {
    const condicoes = ['tipo_documento_id = ?', porTitulo, 'excluido_em IS NULL'];
    if (porLead !== null) condicoes.splice(1, 0, porLead);
    return (
      repo.lista<LinhaDocumento>('documentos', {
        onde: condicoes.join(' AND '),
        parametros: [tipoId, ...doLead, ...doTitulo],
        // Entre irmãos, o mais novo: é o que a tela mostra como atual.
        ordem: { coluna: 'criado_em', direcao: 'desc' },
        limite: 1,
      })[0] ?? null
    );
  };

  if (lead === null) return buscar(null, []);
  return buscar('lead_id = ?', [lead]) ?? buscar('lead_id IS NULL', []);
}

/**
 * O dossiê que a tela mandou substituir, conferido contra a empresa e o tipo.
 *
 * Existe por causa da pasta de documentos da Central (tarefa 4.7): lá a lista
 * é da **empresa inteira**, e `dossieExistente` só alcança o dossiê deste
 * cadastro ou o sem cadastro. Sem isto, substituir um recusado de cadastro
 * anterior criava um segundo dossiê do mesmo tipo ao lado dele — dois "Cartão
 * CNPJ" indistinguíveis e um aviso de recusa que nenhum reenvio limpava, que é
 * a assimetria que D-262 e D-263 proíbem.
 *
 * O id vem da requisição, então **nada** é aceito de palavra: a leitura passa
 * pelo repositório (recorte por organização), e tipo e título precisam bater
 * com o que o formulário diz. Id de outra empresa não é encontrado; id de
 * outro tipo é recusado.
 */
function dossiePedido(
  db: Banco,
  ctx: Contexto,
  documentoId: string,
  tipoId: string,
  titulo: string | null,
): LinhaDocumento | null {
  const linha =
    repositorio(db, ctx).lista<LinhaDocumento>('documentos', {
      onde: 'id = ? AND excluido_em IS NULL',
      parametros: [documentoId],
      limite: 1,
    })[0] ?? null;
  if (!linha) return null;
  if (linha.tipo_documento_id !== tipoId) return null;
  if ((linha.titulo ?? null) !== titulo) return null;
  return linha;
}

function tituloNormalizado(titulo: string | undefined | null): string | null {
  const limpo = (titulo ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  return limpo.length === 0 ? null : limpo;
}

function registrarRecusa(
  db: Banco,
  ctx: Contexto,
  contexto: ContextoEnvio,
  dados: { chaveTipo: string; motivo: MotivoRecusaEnvio; detalhe?: string },
  agora: Date,
): void {
  registrarEvento(
    db,
    {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: ctx.organizationId ?? null,
      acao: ACAO_DOCUMENTO.recusadoNoEnvio,
      entidade: 'documentos',
      campo: dados.chaveTipo,
      // Nada do conteúdo: o motivo e o tipo bastam para a equipe entender, e o
      // arquivo recusado não existe em lugar nenhum.
      detalhe: { motivo: dados.motivo, detalhe: dados.detalhe ?? null },
    },
    agora,
  );
}

/**
 * Recebe um arquivo e o grava como versão nova do dossiê.
 *
 * `chaveTipo` é a chave do catálogo (`CARTAO_CNPJ`, `PROCURACAO`), nunca um id
 * de linha vindo da requisição.
 */
export async function enviarDocumento(
  db: Banco,
  ctx: Contexto,
  entrada: {
    chaveTipo: string;
    titulo?: string | null;
    /**
     * Dossiê que esta versão substitui, quando a tela o nomeia. Conferido
     * contra a organização e o tipo em `dossiePedido`; nunca aceito de palavra.
     */
    documentoId?: string | null;
    arquivo: ArquivoRecebido;
  },
  contexto: ContextoEnvio,
): Promise<ResultadoEnvio> {
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const orgId = orgIdObrigatorio(ctx);

  if (!pode(ctx, 'documento.enviar')) {
    registrarRecusa(db, ctx, contexto, { chaveTipo: entrada.chaveTipo, motivo: 'sem_permissao' }, agora);
    return { ok: false, motivo: 'sem_permissao' };
  }

  const tipo = tipoPorChave(db, entrada.chaveTipo);
  if (!tipo) {
    registrarRecusa(db, ctx, contexto, { chaveTipo: entrada.chaveTipo, motivo: 'tipo_desconhecido' }, agora);
    return { ok: false, motivo: 'tipo_desconhecido' };
  }
  if (tipo.ativo !== 1) {
    registrarRecusa(db, ctx, contexto, { chaveTipo: tipo.chave, motivo: 'tipo_inativo' }, agora);
    return { ok: false, motivo: 'tipo_inativo' };
  }

  const titulo = tituloNormalizado(entrada.titulo);
  // Tipo que aceita vários dossiês precisa de título para distingui-los; tipo
  // que aceita um só não pode receber título, senão o índice único do schema
  // deixaria de valer e apareceriam dois "Cartão CNPJ" na tela.
  if (tipo.multiplos === 1 && titulo === null) {
    return { ok: false, motivo: 'titulo_obrigatorio' };
  }
  if (tipo.multiplos !== 1 && titulo !== null) {
    return { ok: false, motivo: 'titulo_nao_aceito' };
  }

  // Dossiê nomeado pela tela, conferido **antes** de o arquivo ir para o
  // armazenamento: id velho ou de outra empresa não deixa objeto órfão para
  // trás. A transação confere de novo, porque é lá que a decisão vale.
  const pedido = (entrada.documentoId ?? '').trim();
  if (pedido && !dossiePedido(db, ctx, pedido, tipo.id, titulo)) {
    registrarRecusa(
      db,
      ctx,
      contexto,
      { chaveTipo: tipo.chave, motivo: 'dossie_desconhecido' },
      agora,
    );
    return { ok: false, motivo: 'dossie_desconhecido' };
  }

  const validacao = validarArquivo(entrada.arquivo, {
    formatosAceitos: formatosDoTipo(tipo),
    tamanhoMaximoBytes: tipo.tamanho_maximo_bytes,
  });
  if (!validacao.ok) {
    registrarRecusa(
      db,
      ctx,
      contexto,
      { chaveTipo: tipo.chave, motivo: validacao.motivo, detalhe: validacao.detalhe },
      agora,
    );
    return { ok: false, motivo: validacao.motivo, detalhe: validacao.detalhe };
  }
  const aceito = validacao.arquivo;

  // Varredura antes de gravar qualquer coisa (passo 4 do caminho).
  const antivirus = contexto.antivirus ?? portaAntivirus();
  const varredura = await antivirus.varrer({
    conteudo: entrada.arquivo.conteudo,
    nomeOriginal: aceito.nomeOriginal,
    tipoMime: aceito.tipoMime,
    sha256: aceito.sha256,
  });
  if (varredura.status === 'INFECTADO') {
    registrarRecusa(
      db,
      ctx,
      contexto,
      { chaveTipo: tipo.chave, motivo: 'infectado', detalhe: varredura.detalhe ?? undefined },
      agora,
    );
    return { ok: false, motivo: 'infectado', detalhe: varredura.detalhe ?? undefined };
  }

  const repo = repositorio(db, ctx);

  // A chave do arquivo sai do id da versão, não do número dela: o número
  // depende de uma leitura, e essa leitura mora dentro da transação (abaixo).
  const versaoId = novoId('dvs');
  const chave = chaveDaVersaoPorId({
    organizationId: orgId,
    versaoId,
    tipoMime: aceito.tipoMime,
  });

  const armazenamento = contexto.armazenamento ?? portaArmazenamento();
  const gravado = await armazenamento.gravar({
    chave,
    conteudo: entrada.arquivo.conteudo,
    tipoMime: aceito.tipoMime,
  });

  // Tudo o que decide a escrita é lido DENTRO da transação (D-212, D-272).
  // Antes, as quatro leituras ficavam antes do BEGIN e ainda tinham um `await`
  // de rede no meio: dois envios do mesmo dossiê calculavam o mesmo `numero` e
  // batiam no índice único, e o perdedor rebaixava uma versão que já não era a
  // atual e inseria uma segunda `atual = 1` — derrubando a transação depois de
  // o arquivo já ter ido para o armazenamento.
  const gravacao = db.transacao(() => {
    // Lead aberto, quando houver: é o que liga o documento ao cadastro em
    // análise. Documento de empresa já cliente fica sem lead. Lido **antes** do
    // dossiê, porque é ele que diz qual dossiê o reenvio continua.
    const leadAberto = repo.lista<{ id: string }>('leads', {
      colunas: ['id'],
      onde: "excluido_em IS NULL AND status NOT IN ('GANHO', 'PERDIDO', 'ARQUIVADO')",
      ordem: { coluna: 'criado_em', direcao: 'desc' },
      limite: 1,
    });
    const leadId = leadAberto[0]?.id ?? null;
    // Dossiê nomeado pela tela vence a procura: é o que a pessoa está vendo
    // na linha em que clicou. Sem nome, procura-se pela precedência de sempre.
    const existente = pedido
      ? dossiePedido(db, ctx, pedido, tipo.id, titulo)
      : dossieExistente(db, ctx, tipo.id, titulo, leadId);
    // Conferido de novo aqui dentro, e não só antes da gravação do arquivo: é
    // esta leitura que decide a escrita, e leitura que decide escrita mora na
    // transação (D-212, D-272).
    if (pedido && !existente) return { recusado: true as const };

    const documentoId = existente?.id ?? novoId('doc');
    // Dossiê sem cadastro encontrado por quem tem cadastro aberto: é adoção.
    const adotado = existente !== null && existente.lead_id === null && leadId !== null;
    // Duas leituras diferentes de propósito: o maior número já usado define o
    // próximo (número não se reaproveita, nem depois de exclusão lógica), e a
    // versão marcada como atual é a que precisa ser rebaixada.
    const maiorNumero = existente
      ? (repo.lista<VersaoDocumento>('documento_versoes', {
          colunas: ['numero'],
          onde: 'documento_id = ?',
          parametros: [documentoId],
          ordem: { coluna: 'numero', direcao: 'desc' },
          limite: 1,
        })[0]?.numero ?? 0)
      : 0;
    const anterior = existente
      ? repo.lista<VersaoDocumento>('documento_versoes', {
          colunas: ['id', 'numero'],
          onde: 'documento_id = ? AND atual = 1',
          parametros: [documentoId],
          limite: 1,
        })[0]
      : undefined;
    const numero = maiorNumero + 1;

    if (!existente) {
      repo.inserir('documentos', {
        id: documentoId,
        lead_id: leadId,
        tipo_documento_id: tipo.id,
        titulo,
        criado_em: iso,
        atualizado_em: iso,
      });
    } else {
      // Adoção (caso 2 de `dossieExistente`): o dossiê que a empresa entregou
      // sem cadastro aberto passa a ser o dossiê deste cadastro. Sem isto, a
      // decisão da equipe sobre ele não reflete em lead nenhum
      // (`refletirNoLead` devolve SEM_EFEITO) e a tela fica avisando uma recusa
      // que nenhum reenvio limpa. Vai na mesma transação da versão, e o
      // `detalhe` da trilha abaixo registra de onde para onde.
      repo.atualizar('documentos', documentoId, {
        atualizado_em: iso,
        ...(adotado ? { lead_id: leadId } : {}),
      });
      // Rebaixa a versão atual antes de inserir a nova: o índice único parcial
      // recusaria duas atuais, e é essa recusa que impede divergência. Pelo
      // repositório, para a escrita passar pela guarda de isolamento também.
      if (anterior) repo.atualizar('documento_versoes', anterior.id, { atual: 0 });
    }

    repo.inserir('documento_versoes', {
      id: versaoId,
      documento_id: documentoId,
      numero,
      atual: 1,
      nome_original: aceito.nomeOriginal,
      tipo_mime: aceito.tipoMime,
      tamanho_bytes: aceito.tamanhoBytes,
      sha256: aceito.sha256,
      storage_chave: gravado.chave,
      storage_adaptador: gravado.adaptador,
      antivirus_status: varredura.status,
      antivirus_verificado_em: varredura.status === 'PENDENTE' ? null : varredura.verificadoEm,
      antivirus_detalhe: varredura.detalhe,
      enviado_em: iso,
      enviado_por_user_id: ctx.userId ?? null,
      enviado_por_email: contexto.ator.email ?? 'desconhecido',
      enviado_por_area: contexto.origem.area === 'PAINEL' ? 'PAINEL' : 'CENTRAL',
    });
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: orgId,
        acao: ACAO_DOCUMENTO.enviado,
        entidade: 'documento_versoes',
        entidadeId: versaoId,
        campo: tipo.chave,
        // Metadado, nunca conteúdo.
        //
        // Só um prefixo do sha256 entra aqui, e não é economia de espaço: a
        // redação de `lib/log.ts` troca por `[redigido]` todo valor hexadecimal
        // longo, porque é assim que token de sessão e hash de senha vazam para a
        // trilha. A regra está certa e não é para ser afrouxada — e o hash
        // inteiro já vive em `documento_versoes.sha256`, para onde
        // `entidadeId` aponta. O prefixo serve para conferir a olho qual arquivo
        // é qual ao ler a trilha.
        detalhe: {
          documentoId,
          numero,
          substituiu: anterior?.id ?? null,
          cadastro: leadId,
          cadastroAdotado: adotado ? existente?.id ?? null : null,
          nomeOriginal: aceito.nomeOriginal,
          tipoMime: aceito.tipoMime,
          tamanhoBytes: aceito.tamanhoBytes,
          sha256Prefixo: aceito.sha256.slice(0, 12),
          antivirus: varredura.status,
          adaptadorArmazenamento: gravado.adaptador,
        },
      },
      agora,
    );

    return { recusado: false as const, documentoId, numero };
  });

  if (gravacao.recusado) {
    registrarRecusa(
      db,
      ctx,
      contexto,
      { chaveTipo: tipo.chave, motivo: 'dossie_desconhecido' },
      agora,
    );
    return { ok: false, motivo: 'dossie_desconhecido' };
  }

  return {
    ok: true,
    documentoId: gravacao.documentoId,
    versaoId,
    numero: gravacao.numero,
    status: statusDoDocumento({ decisao: null }),
  };
}

/** Mensagem para a tela, por motivo de recusa do envio. */
export function mensagemRecusaEnvio(motivo: MotivoRecusaEnvio, detalhe?: string): string {
  switch (motivo) {
    case 'sem_permissao':
      return 'Seu perfil não pode enviar documentos.';
    case 'tipo_desconhecido':
      return 'Este tipo de documento não existe.';
    case 'tipo_inativo':
      return 'Este tipo de documento não está mais sendo solicitado.';
    case 'titulo_obrigatorio':
      return 'Dê um nome a este documento para diferenciá-lo dos outros do mesmo tipo.';
    case 'titulo_nao_aceito':
      return 'Este tipo de documento não aceita nome próprio.';
    case 'dossie_desconhecido':
      return 'Este documento não está mais na lista. Atualize a página e envie de novo.';
    case 'infectado':
      return 'O arquivo foi recusado pela varredura de segurança.';
    default:
      // Os demais motivos vêm da validação do arquivo e têm texto próprio.
      return mensagemRecusaArquivo(motivo, detalhe);
  }
}

