/**
 * Centro de notificações: criação, caixa de entrada e leitura (seção 6.10;
 * tarefa 7.7).
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Notificação não tem permissão própria no catálogo, e isso é deliberado: a
 * caixa de entrada é **da pessoa**, e a única autorização que faz sentido é
 * "você é o destinatário". Toda função de leitura e de escrita deste módulo
 * monta o `WHERE` com `destinatario_user_id = ctx.userId` por conta própria
 * (D-250), nunca herdando guarda de quem chama, e aplica de novo o recorte por
 * empresa (D-252): sessão de cliente vê só a empresa da sessão, sessão da Flex
 * vê só o que não tem empresa (o aviso interno). Um id de notificação colado na
 * URL por quem não é o destinatário não acha nada — não "dá 403", não acha,
 * porque a existência do aviso de outra pessoa também é informação.
 *
 * Sessão sem vínculo ativo não lê nada: ausência de vínculo é ausência de
 * acesso, e não acesso ao que sobrou.
 *
 * ---------------------------------------------------------------------------
 * Quem dispara
 * ---------------------------------------------------------------------------
 * `notificar` é chamada pelo módulo de negócio, dentro da transação da escrita
 * que justifica o aviso: a notificação de fatura vencida nasce junto da
 * mudança de status da fatura, ou não nasce. Ela não envia nada — o despacho
 * pelos canais externos é de `envio.ts`, que roda **depois** da transação,
 * porque chamada de rede dentro de transação é transação aberta na mão de um
 * fornecedor.
 *
 * `notificar` não grava trilha de auditoria. A notificação é consequência de um
 * fato já auditado pelo módulo que a dispara (a fatura venceu, o contrato foi
 * aceito), e uma segunda linha na trilha dizendo "avisamos" duplicaria o evento
 * sem acrescentar autor nem par de valores. O que a notificação deixa de
 * rastro é a própria linha, com data, e o histórico de envio em `envio.ts`.
 * Marcar como lida também não é alteração relevante: é a pessoa fechando um
 * aviso dela.
 */
import type { Banco, Parametro } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { eContextoDeCliente, type Contexto } from '../tenant/contexto.ts';
import {
  CATALOGO_NOTIFICACOES,
  descricaoDoTipo,
  eTipoConhecido,
  type AreaNotificacao,
  type TipoNotificacao,
} from './catalogo.ts';

export const ROTA_NOTIFICACOES_PAINEL = '/admin/notificacoes';
export const ROTA_NOTIFICACOES_CENTRAL = '/central/notificacoes';

export const POR_PAGINA_PADRAO = 20;
const POR_PAGINA_MAXIMO = 100;
/** Teto da contagem: número exato acima disso não muda decisão nenhuma. */
const TETO_CONTAGEM = 500;

/** A caixa de entrada desta sessão fica no Painel ou na Central? */
export function areaDaSessao(ctx: Contexto): AreaNotificacao {
  return ctx.escopo === 'FLEX' ? 'PAINEL' : 'CENTRAL';
}

export function rotaDaArea(area: AreaNotificacao): string {
  return area === 'PAINEL' ? ROTA_NOTIFICACOES_PAINEL : ROTA_NOTIFICACOES_CENTRAL;
}

/** A sessão não tem caixa de entrada: sem vínculo, ou cliente sem empresa. */
export class SemCaixaDeEntradaError extends Error {
  readonly status = 403;
  constructor(motivo: string) {
    super(`Esta sessão não tem caixa de notificações: ${motivo}.`);
    this.name = 'SemCaixaDeEntradaError';
  }
}

/** Notificação mal formada no código que a dispara. Erro de programação. */
export class NotificacaoInvalidaError extends Error {
  readonly campo: string;
  constructor(campo: string, motivo: string) {
    super(`Notificação inválida em "${campo}": ${motivo}`);
    this.name = 'NotificacaoInvalidaError';
    this.campo = campo;
  }
}

// ---------------------------------------------------------------------------
// Criação
// ---------------------------------------------------------------------------

export type NovaNotificacao = {
  tipo: TipoNotificacao;
  /** Destinatário. Uma pessoa por notificação. */
  destinatarioUserId: string;
  /** Obrigatória para tipo de área `CENTRAL`; proibida para `PAINEL`. */
  organizationId?: string | null;
  titulo: string;
  corpo: string;
  entidade?: string | null;
  entidadeId?: string | null;
  /** Rota relativa da própria aplicação, ou nulo. */
  caminho?: string | null;
  /**
   * Chave determinística que impede o aviso repetido. Com ela, chamar
   * `notificar` duas vezes devolve a mesma notificação e `repetida: true`.
   */
  chaveIdempotencia?: string | null;
};

export type ResultadoNotificacao = {
  id: string;
  /** `true` quando a chave de idempotência já existia e nada foi criado. */
  repetida: boolean;
};

const LIMITE_TITULO = 160;
const LIMITE_CORPO = 2000;

function exigirTexto(
  campo: string,
  valor: string,
  limite: number,
  umaLinha = false,
): string {
  const limpo = valor.trim();
  if (limpo === '') throw new NotificacaoInvalidaError(campo, 'vazio');
  if (limpo.length > limite) {
    throw new NotificacaoInvalidaError(campo, `mais de ${limite} caracteres`);
  }
  // Título vira assunto de e-mail, e `validarMensagem` recusa quebra de linha
  // no assunto: um título com `\n` sairia daqui válido e morreria no envio,
  // como uma linha `FALHOU` que ninguém sabe explicar.
  if (umaLinha && /[\r\n]/.test(limpo)) {
    throw new NotificacaoInvalidaError(campo, 'tem quebra de linha');
  }
  return limpo;
}

/**
 * O caminho é rota interna desta aplicação?
 *
 * `startsWith('/')` sozinho **não** basta, e era o que havia aqui: `//host` é
 * URL absoluta protocolo-relativa, começa com barra e leva o usuário para fora
 * do domínio — exatamente o phishing que a regra diz impedir. A contrabarra
 * entra na recusa porque alguns navegadores a tratam como barra, e `..` porque
 * caminho que sobe não é rota desta aplicação. Mesma política de
 * `destinoSeguro` em `lib/auth/rotas.ts`, que guarda o destino pós-login.
 */
export function eCaminhoInterno(caminho: string): boolean {
  if (!caminho.startsWith('/') || caminho.startsWith('//')) return false;
  if (caminho.includes('\\') || caminho.includes('..')) return false;
  let decodificado = caminho;
  try {
    decodificado = decodeURIComponent(caminho);
  } catch {
    // Percentual malformado: recusa, em vez de adivinhar o que ele queria ser.
    return false;
  }
  return !(
    decodificado.startsWith('//') ||
    decodificado.includes('\\') ||
    decodificado.includes('..')
  );
}

/**
 * A chave gravada no banco, com empresa e destinatário dentro.
 *
 * A coluna é UNIQUE na plataforma inteira, e quem chama monta a chave a partir
 * do negócio ("fatura.vencida:inv_1:2026-11"). Sem o prefixo, duas empresas com
 * a mesma regra colidiriam e a segunda ficaria sem aviso. É o mesmo desenho do
 * UNIQUE composto de `cobranca_alertas` na migração `023`, feito aqui em texto
 * porque a chave é opcional.
 */
function chaveCompleta(
  chave: string | null | undefined,
  organizationId: string | null,
  destinatarioUserId: string,
): string | null {
  if (!chave) return null;
  return `${organizationId ?? 'flex'}:${destinatarioUserId}:${chave}`;
}

/**
 * Já existe aviso com esta chave de negócio para este destinatário?
 *
 * Os três filtros, e não só a chave: a coluna é UNIQUE na plataforma inteira, e
 * uma chave de negócio sem recorte ("fatura.vencida:2026-11") faria o aviso da
 * primeira empresa **suprimir** o da segunda, que ficaria sem aviso nenhum. A
 * chave gravada já carrega empresa e destinatário (ver `chaveCompleta`), e o
 * `WHERE` os repete porque toda leitura desta tabela filtra por empresa e por
 * destinatário — sem exceção.
 *
 * É exportada porque `notificar` não é o único a precisar da pergunta: a rodada
 * de automações a repete **depois** de um erro de escrita, para separar "outra
 * rodada já gravou este aviso" de "falhou de verdade" (D-B79). Quem chama de
 * fora passa a chave de negócio, nunca a chave já prefixada: o prefixo é desta
 * função, e montá-lo fora abriria a porta para leitura sem recorte de empresa.
 */
export function avisoExistente(
  db: Banco,
  busca: {
    chaveIdempotencia: string | null | undefined;
    destinatarioUserId: string;
    organizationId: string | null;
  },
): { id: string } | null {
  const chave = chaveCompleta(
    busca.chaveIdempotencia,
    busca.organizationId,
    busca.destinatarioUserId,
  );
  if (!chave) return null;
  return db.one<{ id: string }>(
    `SELECT id FROM notificacoes
      WHERE chave_idempotencia = ?
        AND destinatario_user_id = ?
        AND ${busca.organizationId ? 'organization_id = ?' : 'organization_id IS NULL'}`,
    busca.organizationId
      ? [chave, busca.destinatarioUserId, busca.organizationId]
      : [chave, busca.destinatarioUserId],
  );
}

/** O destinatário tem vínculo ativo com a empresa do aviso? */
function exigirVinculo(
  db: Banco,
  destinatarioUserId: string,
  organizationId: string | null,
): void {
  const vinculo = db.one<{ id: string }>(
    `SELECT id FROM memberships
      WHERE user_id = ?
        AND revogado_em IS NULL
        AND ${organizationId ? 'organization_id = ?' : 'organization_id IS NULL'}
      LIMIT 1`,
    organizationId ? [destinatarioUserId, organizationId] : [destinatarioUserId],
  );
  if (!vinculo) {
    throw new NotificacaoInvalidaError(
      'destinatarioUserId',
      organizationId
        ? 'não tem vínculo ativo com a empresa do aviso'
        : 'não tem vínculo ativo da Flex',
    );
  }
}

/**
 * Cria a notificação interna (a linha que o sino conta).
 *
 * As três regras que esta função garante antes de encostar no banco, para que o
 * erro apareça no nome do campo e não como violação de CHECK:
 *
 *  1. tipo conhecido no catálogo;
 *  2. empresa coerente com a área do tipo — `CENTRAL` exige, `PAINEL` proíbe.
 *     É o que mantém todo aviso de cliente dentro de um recorte por tenant;
 *  3. caminho relativo. Endereço absoluto em notificação é phishing assinado
 *     pela plataforma.
 */
export function notificar(
  db: Banco,
  nova: NovaNotificacao,
  agora = new Date(),
): ResultadoNotificacao {
  if (!eTipoConhecido(nova.tipo)) {
    throw new NotificacaoInvalidaError('tipo', `fora do catálogo: ${nova.tipo}`);
  }
  const { area } = descricaoDoTipo(nova.tipo);
  const organizationId = nova.organizationId ?? null;

  if (area === 'CENTRAL' && !organizationId) {
    throw new NotificacaoInvalidaError('organizationId', 'aviso da Central exige a empresa');
  }
  if (area === 'PAINEL' && organizationId) {
    throw new NotificacaoInvalidaError(
      'organizationId',
      'aviso interno do Painel não pertence a uma empresa',
    );
  }
  if (!nova.destinatarioUserId.trim()) {
    throw new NotificacaoInvalidaError('destinatarioUserId', 'vazio');
  }
  if (nova.caminho && !eCaminhoInterno(nova.caminho)) {
    throw new NotificacaoInvalidaError(
      'caminho',
      'precisa ser rota interna desta aplicação, começando com "/" e sem "//", ".." ou "\\"',
    );
  }

  // O destinatário tem de ter vínculo ativo com a empresa do aviso. Sem esta
  // conferência, um aviso nasce válido e **invisível**: nenhum recorte o
  // alcança, e quem o disparou acha que avisou alguém.
  exigirVinculo(db, nova.destinatarioUserId, organizationId);

  const titulo = exigirTexto('titulo', nova.titulo, LIMITE_TITULO, true);
  const corpo = exigirTexto('corpo', nova.corpo, LIMITE_CORPO);
  const chave = chaveCompleta(nova.chaveIdempotencia, organizationId, nova.destinatarioUserId);

  if (chave) {
    const existente = avisoExistente(db, {
      chaveIdempotencia: nova.chaveIdempotencia,
      destinatarioUserId: nova.destinatarioUserId,
      organizationId,
    });
    if (existente) return { id: existente.id, repetida: true };
  }

  const id = novoId('ntf');
  db.run(
    `INSERT INTO notificacoes (
       id, organization_id, destinatario_user_id, tipo, area,
       titulo, corpo, entidade, entidade_id, caminho,
       chave_idempotencia, criada_em
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      organizationId,
      nova.destinatarioUserId,
      nova.tipo,
      area,
      titulo,
      corpo,
      nova.entidade ?? null,
      nova.entidadeId ?? null,
      nova.caminho ?? null,
      chave,
      agora.toISOString(),
    ],
  );

  return { id, repetida: false };
}

// ---------------------------------------------------------------------------
// Caixa de entrada
// ---------------------------------------------------------------------------

export type SituacaoFiltro = 'TODAS' | 'NAO_LIDAS';

export type FiltroNotificacoes = {
  situacao: SituacaoFiltro;
  tipo: TipoNotificacao | null;
  pagina: number;
  porPagina: number;
};

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  return (Array.isArray(valor) ? valor[0] : valor) ?? '';
}

function inteiro(valor: ValorParametro, padrao: number, minimo: number, maximo: number): number {
  const numero = Number.parseInt(primeiro(valor), 10);
  if (!Number.isFinite(numero)) return padrao;
  return Math.min(Math.max(numero, minimo), maximo);
}

export function filtroDasNotificacoes(
  params: Record<string, ValorParametro> = {},
): FiltroNotificacoes {
  const situacao = primeiro(params.situacao) === 'nao_lidas' ? 'NAO_LIDAS' : 'TODAS';
  const tipoBruto = primeiro(params.tipo);
  return {
    situacao,
    tipo: eTipoConhecido(tipoBruto) ? tipoBruto : null,
    pagina: inteiro(params.pagina, 1, 1, 100000),
    porPagina: inteiro(params.porPagina, POR_PAGINA_PADRAO, 5, POR_PAGINA_MAXIMO),
  };
}

type Recorte = { sql: string; parametros: Parametro[] };

/**
 * O `WHERE` da caixa de entrada desta sessão.
 *
 * Exportada para o teste de isolamento, e só por isso: ela não lê banco nem
 * devolve dado, monta texto. Três condições, e nenhuma vem da requisição:
 * destinatário (a sessão), área (o escopo da sessão) e empresa (a da sessão,
 * ou "nenhuma" para a Flex).
 */
export function recorteDaCaixa(ctx: Contexto): Recorte {
  if (ctx.papel === 'SEM_VINCULO') {
    throw new SemCaixaDeEntradaError('a sessão não tem vínculo ativo');
  }
  if (ctx.escopo === 'CLIENTE' && !eContextoDeCliente(ctx)) {
    throw new SemCaixaDeEntradaError('sessão de cliente sem empresa');
  }

  const partes = ['destinatario_user_id = ?', 'area = ?'];
  const parametros: Parametro[] = [ctx.userId, areaDaSessao(ctx)];

  if (eContextoDeCliente(ctx)) {
    partes.push('organization_id = ?');
    parametros.push(ctx.organizationId);
  } else {
    // Aviso interno da Flex não é de nenhum cliente, e a equipe não recebe
    // notificação dentro do recorte de uma empresa.
    partes.push('organization_id IS NULL');
  }

  return { sql: `WHERE ${partes.join(' AND ')}`, parametros };
}

export type LinhaNotificacao = {
  id: string;
  tipo: TipoNotificacao;
  rotulo: string;
  grupo: string;
  titulo: string;
  corpo: string;
  caminho: string | null;
  criadaEm: string;
  criadaEmBR: string;
  lida: boolean;
  lidaEmBR: string | null;
  /** O que aconteceu em cada canal externo, para a linha do histórico. */
  envios: EnvioResumido[];
};

export type EnvioResumido = {
  canal: string;
  status: 'ENFILEIRADO' | 'ENVIADO' | 'FALHOU';
  destino: string;
  motivoFalha: string | null;
  quandoBR: string;
};

export type PaginaNotificacoes = {
  itens: LinhaNotificacao[];
  total: number;
  totalTruncado: boolean;
  naoLidas: number;
  pagina: number;
  porPagina: number;
  paginas: number;
  /** Tipos presentes na caixa, para o filtro. Nunca o catálogo inteiro. */
  tiposPresentes: { tipo: TipoNotificacao; rotulo: string }[];
};

type LinhaBruta = {
  id: string;
  tipo: string;
  titulo: string;
  corpo: string;
  caminho: string | null;
  criada_em: string;
  lida_em: string | null;
};

function rotuloDoTipo(tipo: string): { rotulo: string; grupo: string } {
  // Tipo que saiu do catálogo depois de já ter gerado aviso: a linha continua
  // legível, com o próprio tipo como rótulo, em vez de desaparecer da tela.
  if (!eTipoConhecido(tipo)) return { rotulo: tipo, grupo: 'Outros' };
  const d = CATALOGO_NOTIFICACOES[tipo];
  return { rotulo: d.rotulo, grupo: d.grupo };
}

/** Quantas notificações não lidas esta sessão tem. É o número do sino. */
export function contarNaoLidas(db: Banco, ctx: Contexto): number {
  const recorte = recorteDaCaixa(ctx);
  const linha = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total FROM (
       SELECT id FROM notificacoes ${recorte.sql} AND lida_em IS NULL
       LIMIT ${TETO_CONTAGEM + 1}
     )`,
    recorte.parametros,
  );
  return linha?.total ?? 0;
}

/**
 * A caixa de entrada desta sessão, paginada no servidor.
 *
 * Página além do fim volta para a última (D-B66): a pessoa que marcou tudo como
 * lido e recarregou a página 3 recebe a última página que existe, não uma lista
 * vazia que parece perda de dado.
 */
export function minhasNotificacoes(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroNotificacoes,
): PaginaNotificacoes {
  const recorte = recorteDaCaixa(ctx);

  const condicoes = [recorte.sql];
  const parametros = [...recorte.parametros];
  if (filtro.situacao === 'NAO_LIDAS') condicoes.push('AND lida_em IS NULL');
  if (filtro.tipo) {
    condicoes.push('AND tipo = ?');
    parametros.push(filtro.tipo);
  }
  const onde = condicoes.join(' ');

  const contagem = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total FROM (
       SELECT id FROM notificacoes ${onde} LIMIT ${TETO_CONTAGEM + 1}
     )`,
    parametros,
  );
  const bruto = contagem?.total ?? 0;
  const totalTruncado = bruto > TETO_CONTAGEM;
  const total = totalTruncado ? TETO_CONTAGEM : bruto;

  const paginas = Math.max(1, Math.ceil(total / filtro.porPagina));
  const pagina = Math.min(filtro.pagina, paginas);
  const deslocamento = (pagina - 1) * filtro.porPagina;

  const brutas = db.query<LinhaBruta>(
    `SELECT id, tipo, titulo, corpo, caminho, criada_em, lida_em
       FROM notificacoes
       ${onde}
      ORDER BY criada_em DESC, id DESC
      LIMIT ? OFFSET ?`,
    [...parametros, filtro.porPagina, deslocamento],
  );

  const envios = enviosDasNotificacoes(
    db,
    ctx,
    brutas.map((l) => l.id),
  );

  const itens = brutas.map((bruta): LinhaNotificacao => {
    const { rotulo, grupo } = rotuloDoTipo(bruta.tipo);
    return {
      id: bruta.id,
      tipo: bruta.tipo as TipoNotificacao,
      rotulo,
      grupo,
      titulo: bruta.titulo,
      corpo: bruta.corpo,
      caminho: bruta.caminho,
      criadaEm: bruta.criada_em,
      criadaEmBR: dataHoraBR(bruta.criada_em),
      lida: bruta.lida_em !== null,
      lidaEmBR: bruta.lida_em ? dataHoraBR(bruta.lida_em) : null,
      envios: envios.get(bruta.id) ?? [],
    };
  });

  return {
    itens,
    total,
    totalTruncado,
    naoLidas: contarNaoLidas(db, ctx),
    pagina,
    porPagina: filtro.porPagina,
    paginas,
    tiposPresentes: tiposNaCaixa(db, ctx),
  };
}

/**
 * O histórico de envio das notificações da página.
 *
 * Recorte próprio (D-252): o `WHERE` repete destinatário e empresa em
 * `notificacao_envios` em vez de confiar em "os ids vieram de uma consulta já
 * filtrada". A tabela carrega as duas colunas justamente para isso.
 */
function enviosDasNotificacoes(
  db: Banco,
  ctx: Contexto,
  ids: readonly string[],
): Map<string, EnvioResumido[]> {
  const mapa = new Map<string, EnvioResumido[]>();
  if (ids.length === 0) return mapa;

  const cliente = eContextoDeCliente(ctx);
  const marcas = ids.map(() => '?').join(', ');
  const linhas = db.query<{
    notificacao_id: string;
    canal: string;
    status: 'ENFILEIRADO' | 'ENVIADO' | 'FALHOU';
    destino: string;
    motivo_falha: string | null;
    criado_em: string;
    enviado_em: string | null;
  }>(
    `SELECT notificacao_id, canal, status, destino, motivo_falha, criado_em, enviado_em
       FROM notificacao_envios
      WHERE notificacao_id IN (${marcas})
        AND destinatario_user_id = ?
        AND ${cliente ? 'organization_id = ?' : 'organization_id IS NULL'}
      ORDER BY criado_em ASC, id ASC`,
    cliente
      ? [...ids, ctx.userId, ctx.organizationId]
      : [...ids, ctx.userId],
  );

  for (const linha of linhas) {
    const lista = mapa.get(linha.notificacao_id) ?? [];
    lista.push({
      canal: linha.canal,
      status: linha.status,
      destino: linha.destino,
      motivoFalha: linha.motivo_falha,
      quandoBR: dataHoraBR(linha.enviado_em ?? linha.criado_em),
    });
    mapa.set(linha.notificacao_id, lista);
  }
  return mapa;
}

/** Tipos que a pessoa realmente recebeu, para o filtro da tela. */
function tiposNaCaixa(db: Banco, ctx: Contexto): { tipo: TipoNotificacao; rotulo: string }[] {
  const recorte = recorteDaCaixa(ctx);
  return db
    .query<{ tipo: string }>(
      `SELECT tipo FROM notificacoes ${recorte.sql} GROUP BY tipo ORDER BY tipo`,
      recorte.parametros,
    )
    .filter((l) => eTipoConhecido(l.tipo))
    .map((l) => ({
      tipo: l.tipo as TipoNotificacao,
      rotulo: CATALOGO_NOTIFICACOES[l.tipo as TipoNotificacao].rotulo,
    }));
}

/**
 * Marca uma notificação como lida. Devolve `false` quando a linha não é desta
 * sessão — e não levanta erro, porque recusar com erro ensinaria que o id
 * existe.
 *
 * Idempotente: marcar duas vezes mantém o primeiro instante, que é quando a
 * pessoa de fato leu.
 */
export function marcarComoLida(
  db: Banco,
  ctx: Contexto,
  notificacaoId: string,
  agora = new Date(),
): boolean {
  const recorte = recorteDaCaixa(ctx);
  const resultado = db.run(
    `UPDATE notificacoes
        SET lida_em = ?
      ${recorte.sql} AND id = ? AND lida_em IS NULL`,
    [agora.toISOString(), ...recorte.parametros, notificacaoId],
  );
  if (resultado.alteradas > 0) return true;

  // Já estava lida conta como sucesso; inexistente ou de outra pessoa, não.
  const existe = db.one<{ id: string }>(
    `SELECT id FROM notificacoes ${recorte.sql} AND id = ?`,
    [...recorte.parametros, notificacaoId],
  );
  return existe !== null;
}

/** Marca como lidas todas as não lidas desta sessão. Devolve quantas mudaram. */
export function marcarTodasComoLidas(db: Banco, ctx: Contexto, agora = new Date()): number {
  const recorte = recorteDaCaixa(ctx);
  const resultado = db.run(
    `UPDATE notificacoes
        SET lida_em = ?
      ${recorte.sql} AND lida_em IS NULL`,
    [agora.toISOString(), ...recorte.parametros],
  );
  return resultado.alteradas;
}
