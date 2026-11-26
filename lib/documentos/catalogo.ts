/**
 * Catálogo de documentos exigidos, configurável pelo Painel (seção 4.4: "a
 * lista deve ser configurável pelo Painel Administrativo, pois a documentação
 * exigida pode variar"; tarefa 3.7).
 *
 * Este módulo é o único lugar que escreve em `tipos_documento`. A tabela nasceu
 * em `008_documentos.sql` com as colunas todas; o que faltava era o caminho que
 * permite à equipe mexer nelas sem abrir o banco, com validação e trilha.
 *
 * ---------------------------------------------------------------------------
 * Quatro regras que este módulo não negocia
 * ---------------------------------------------------------------------------
 * **a chave é imutável.** `chave` identifica o tipo em código e em
 * `lead_pendencias.referencia`: reescrevê-la órfanaria todo pedido de
 * complementação já aberto. O rótulo que a equipe quer corrigir é `nome`, que é
 * livre.
 *
 * **tipo não se apaga, se desativa.** Documento já enviado precisa continuar
 * sabendo a que exigência respondeu, e `documentos.tipo_documento_id` é
 * `ON DELETE RESTRICT` justamente por isso. Não existe função de exclusão aqui.
 *
 * **desativar não abandona pedido vivo.** Os leitores do cadastro só enxergam
 * tipo ativo (`tiposDeDocumento`), então desativar um tipo com pedido aberto
 * deixaria o interessado com uma pendência que ele não tem onde cumprir. A
 * desativação é recusada enquanto houver pedido `ABERTA` ou `RESPONDIDA`.
 *
 * **só entra formato que a aplicação sabe conferir.** `validarArquivo` recusa
 * MIME sem assinatura conhecida (`EXTENSOES_POR_MIME`); aceitar um no catálogo
 * seria anunciar na tela um formato que o envio sempre recusaria.
 *
 * ---------------------------------------------------------------------------
 * Trilha dentro da transação
 * ---------------------------------------------------------------------------
 * Aqui a auditoria é gravada **dentro** do `db.transacao` que altera a linha, e
 * não depois dele. O padrão vigente no projeto é o inverso e está anotado como
 * dívida (tarefa 3.23): falha entre o commit e o registro deixa alteração sem
 * trilha, contra a seção 8. Como esta mutação não dispara aviso nem chamada
 * externa, não havia motivo para repetir a dívida em código novo.
 */
import type { Banco } from '../db/driver.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import { registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import { config } from '../config/ambiente.ts';
import { novoId } from '../dominio/id.ts';
import {
  ESCOPOS_DOCUMENTO,
  EXTENSOES_POR_MIME,
  FORMATOS_MIME_PADRAO,
  OBRIGATORIEDADES,
  type EscopoDocumento,
  type Obrigatoriedade,
} from '../dominio/documentos.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { tiposDeDocumento, type TipoDocumento } from './upload.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_CATALOGO = {
  criado: 'tipo_documento.criado',
  alterado: 'tipo_documento.alterado',
} as const;

/** Permissão de Painel que a seção 6.6 reserva para esta configuração. */
export const PERMISSAO_CATALOGO = 'catalogo_documento.gerenciar';

/**
 * Limites de texto do catálogo.
 *
 * `condicao` tem mínimo porque condicional é exigência que o interessado só
 * cumpre se souber quando ela se aplica: "quando necessário" sozinho não diz
 * nada, e o CHECK do banco só cobra que o campo não seja nulo.
 */
export const LIMITES_CATALOGO = {
  chave: { minimo: 3, maximo: 40 },
  nome: { minimo: 3, maximo: 150 },
  descricao: { maximo: 500 },
  condicao: { minimo: 10, maximo: 300 },
  ordem: { minimo: 0, maximo: 9999 },
} as const;

/** Formato da chave: maiúscula, dígito e sublinhado, começando por letra. */
const CHAVE_VALIDA = /^[A-Z][A-Z0-9_]*$/;

/** Formatos que a aplicação sabe conferir por assinatura de conteúdo. */
export const FORMATOS_VERIFICAVEIS = Object.keys(EXTENSOES_POR_MIME);

export type ContextoCatalogo = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

/**
 * Campos editáveis de um tipo.
 *
 * Campo ausente preserva o valor atual; campo com `null` apaga o que é
 * opcional (`descricao`, `condicao`, `tamanhoMaximoBytes`). É a mesma convenção
 * de nota interna em D-137: "não mandei" e "mandei vazio" são pedidos
 * diferentes.
 */
export type CamposTipo = {
  nome?: string;
  descricao?: string | null;
  obrigatoriedade?: Obrigatoriedade | string;
  condicao?: string | null;
  escopo?: EscopoDocumento | string;
  formatosMime?: readonly string[];
  tamanhoMaximoBytes?: number | null;
  sensivel?: boolean;
  multiplos?: boolean;
  ordem?: number;
  ativo?: boolean;
};

export type EntradaCriacao = CamposTipo & {
  /** Identificador estável. Obrigatório na criação e imutável depois. */
  chave: string;
  nome: string;
  obrigatoriedade: Obrigatoriedade | string;
};

export type EntradaEdicao = CamposTipo & {
  tipoId: string;
  /** Aceita por conveniência da tela, mas tem de ser igual à chave gravada. */
  chave?: string;
};

export type MotivoRecusaCatalogo =
  | 'tipo_inexistente'
  | 'chave_ausente'
  | 'chave_invalida'
  | 'chave_curta'
  | 'chave_longa'
  | 'chave_em_uso'
  | 'chave_imutavel'
  | 'nome_ausente'
  | 'nome_curto'
  | 'nome_longo'
  | 'descricao_longa'
  | 'obrigatoriedade_invalida'
  | 'condicao_ausente'
  | 'condicao_curta'
  | 'condicao_longa'
  | 'escopo_invalido'
  | 'formatos_vazios'
  | 'formato_nao_verificavel'
  | 'tamanho_invalido'
  | 'tamanho_acima_do_global'
  | 'ordem_invalida'
  | 'multiplos_em_uso'
  | 'pendencia_viva';

export type ResultadoCatalogo =
  | { ok: true; tipoId: string; chave: string; alterou: boolean }
  | { ok: false; motivo: MotivoRecusaCatalogo; campo?: string; detalhe?: string };

/** Quanto de dado real já depende de um tipo. Alimenta regra e tela. */
export type UsoDoTipo = {
  /** Dossiês vivos (não excluídos) do tipo, em qualquer empresa. */
  dossies: number;
  /** Empresas com mais de um dossiê do tipo — o que trava desligar `multiplos`. */
  organizacoesComVarios: number;
  /** Pedidos de complementação abertos ou respondidos apontando para o tipo. */
  pendenciasVivas: number;
};

type LinhaTipo = TipoDocumento;

function limpar(valor: string | null | undefined): string | null {
  if (valor === undefined || valor === null) return null;
  const texto = valor.replace(/\s+/g, ' ').trim();
  return texto.length === 0 ? null : texto;
}

/** Lista crua de formatos gravada no tipo, já normalizada. */
export function formatosDoTipo(tipo: Pick<TipoDocumento, 'formatos_mime'>): string[] {
  try {
    const lista = JSON.parse(tipo.formatos_mime) as unknown;
    if (Array.isArray(lista) && lista.every((x) => typeof x === 'string')) return lista;
  } catch {
    // JSON quebrado no catálogo: lista vazia, que é o lado seguro — o envio
    // recusa por formato em vez de aceitar qualquer arquivo.
  }
  return [];
}

export function usoDoTipo(db: Banco, tipoId: string): UsoDoTipo {
  const dossies =
    db.one<{ total: number }>(
      `SELECT count(*) AS total FROM documentos
        WHERE tipo_documento_id = ? AND excluido_em IS NULL`,
      [tipoId],
    )?.total ?? 0;

  const organizacoesComVarios =
    db.one<{ total: number }>(
      `SELECT count(*) AS total FROM (
         SELECT organization_id FROM documentos
          WHERE tipo_documento_id = ? AND excluido_em IS NULL
          GROUP BY organization_id
         HAVING count(*) > 1
       )`,
      [tipoId],
    )?.total ?? 0;

  // A pendência aponta para a CHAVE do tipo, não para o id (ver tarefa 3.22).
  const pendenciasVivas =
    db.one<{ total: number }>(
      `SELECT count(*) AS total FROM lead_pendencias p
         JOIN tipos_documento t ON t.chave = p.referencia
        WHERE t.id = ? AND p.tipo = 'DOCUMENTO'
          AND p.status IN ('ABERTA', 'RESPONDIDA')`,
      [tipoId],
    )?.total ?? 0;

  return { dossies, organizacoesComVarios, pendenciasVivas };
}

/** O catálogo inteiro, ativo e inativo, com o uso de cada tipo. Para a tela. */
export function catalogoComUso(db: Banco): Array<{ tipo: TipoDocumento; uso: UsoDoTipo }> {
  return tiposDeDocumento(db, { incluirInativos: true }).map((tipo) => ({
    tipo,
    uso: usoDoTipo(db, tipo.id),
  }));
}

type Validado = {
  nome: string;
  descricao: string | null;
  obrigatoriedade: Obrigatoriedade;
  condicao: string | null;
  escopo: EscopoDocumento;
  formatos: string[];
  tamanhoMaximoBytes: number | null;
  sensivel: number;
  multiplos: number;
  ordem: number;
  ativo: number;
};

type Recusa = Extract<ResultadoCatalogo, { ok: false }>;

function recusar(motivo: MotivoRecusaCatalogo, campo?: string, detalhe?: string): Recusa {
  return { ok: false, motivo, campo, detalhe };
}

function eInteiro(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor);
}

/**
 * Funde os campos enviados com o que já está gravado e valida o resultado.
 * `atual` é nulo na criação.
 */
function validar(campos: CamposTipo, atual: LinhaTipo | null): Validado | Recusa {
  const nome = campos.nome !== undefined ? limpar(campos.nome) : limpar(atual?.nome);
  if (!nome) return recusar('nome_ausente', 'nome');
  if (nome.length < LIMITES_CATALOGO.nome.minimo) return recusar('nome_curto', 'nome');
  if (nome.length > LIMITES_CATALOGO.nome.maximo) return recusar('nome_longo', 'nome');

  const descricao =
    campos.descricao !== undefined ? limpar(campos.descricao) : limpar(atual?.descricao);
  if (descricao && descricao.length > LIMITES_CATALOGO.descricao.maximo) {
    return recusar('descricao_longa', 'descricao');
  }

  const obrigatoriedadeBruta =
    campos.obrigatoriedade !== undefined ? campos.obrigatoriedade : atual?.obrigatoriedade;
  if (!(OBRIGATORIEDADES as readonly string[]).includes(String(obrigatoriedadeBruta))) {
    return recusar('obrigatoriedade_invalida', 'obrigatoriedade');
  }
  const obrigatoriedade = obrigatoriedadeBruta as Obrigatoriedade;

  // Condição só existe em tipo condicional. Em OBRIGATORIO e OPCIONAL ela é
  // apagada: texto de "quando se aplica" pendurado em exigência que vale
  // sempre (ou nunca) é campo que mente na tela do interessado.
  let condicao: string | null = null;
  if (obrigatoriedade === 'CONDICIONAL') {
    condicao = campos.condicao !== undefined ? limpar(campos.condicao) : limpar(atual?.condicao);
    if (!condicao) return recusar('condicao_ausente', 'condicao');
    if (condicao.length < LIMITES_CATALOGO.condicao.minimo) {
      return recusar('condicao_curta', 'condicao');
    }
    if (condicao.length > LIMITES_CATALOGO.condicao.maximo) {
      return recusar('condicao_longa', 'condicao');
    }
  }

  const escopoBruto = campos.escopo !== undefined ? campos.escopo : atual?.escopo;
  if (!(ESCOPOS_DOCUMENTO as readonly string[]).includes(String(escopoBruto))) {
    return recusar('escopo_invalido', 'escopo');
  }
  const escopo = escopoBruto as EscopoDocumento;

  const formatosBrutos =
    campos.formatosMime !== undefined
      ? campos.formatosMime
      : atual
        ? formatosDoTipo(atual)
        : FORMATOS_MIME_PADRAO;
  const formatos: string[] = [];
  for (const bruto of formatosBrutos) {
    const mime = String(bruto).split(';')[0]!.trim().toLowerCase();
    if (mime.length === 0) continue;
    if (!FORMATOS_VERIFICAVEIS.includes(mime)) {
      return recusar('formato_nao_verificavel', 'formatosMime', mime);
    }
    if (!formatos.includes(mime)) formatos.push(mime);
  }
  if (formatos.length === 0) return recusar('formatos_vazios', 'formatosMime');

  let tamanhoMaximoBytes: number | null;
  if (campos.tamanhoMaximoBytes === undefined) {
    tamanhoMaximoBytes = atual?.tamanho_maximo_bytes ?? null;
  } else if (campos.tamanhoMaximoBytes === null) {
    tamanhoMaximoBytes = null;
  } else {
    if (!eInteiro(campos.tamanhoMaximoBytes) || campos.tamanhoMaximoBytes <= 0) {
      return recusar('tamanho_invalido', 'tamanhoMaximoBytes');
    }
    // Acima do teto global o valor seria decorativo: `tetoDeTamanho` usa o
    // menor dos dois, e a tela anunciaria um limite que o envio não concede.
    if (campos.tamanhoMaximoBytes > config.documentoTamanhoMaximoBytes) {
      return recusar(
        'tamanho_acima_do_global',
        'tamanhoMaximoBytes',
        String(config.documentoTamanhoMaximoBytes),
      );
    }
    tamanhoMaximoBytes = campos.tamanhoMaximoBytes;
  }

  let ordem: number;
  if (campos.ordem === undefined) {
    ordem = atual?.ordem ?? 0;
  } else {
    if (
      !eInteiro(campos.ordem) ||
      campos.ordem < LIMITES_CATALOGO.ordem.minimo ||
      campos.ordem > LIMITES_CATALOGO.ordem.maximo
    ) {
      return recusar('ordem_invalida', 'ordem');
    }
    ordem = campos.ordem;
  }

  const booleano = (enviado: boolean | undefined, gravado: number | undefined) =>
    enviado === undefined ? (gravado ?? 0) : enviado ? 1 : 0;

  return {
    nome,
    descricao,
    obrigatoriedade,
    condicao,
    escopo,
    formatos,
    tamanhoMaximoBytes,
    sensivel: booleano(campos.sensivel, atual?.sensivel),
    multiplos: booleano(campos.multiplos, atual?.multiplos),
    ordem,
    ativo: booleano(campos.ativo, atual?.ativo ?? 1),
  };
}

function eRecusa(valor: Validado | Recusa): valor is Recusa {
  return 'ok' in valor && valor.ok === false;
}

/** Como o campo entra na trilha: um objeto por linha de `tipos_documento`. */
function paraTrilha(valido: Validado) {
  return {
    nome: valido.nome,
    descricao: valido.descricao,
    obrigatoriedade: valido.obrigatoriedade,
    condicao: valido.condicao,
    escopo: valido.escopo,
    formatos_mime: JSON.stringify(valido.formatos),
    tamanho_maximo_bytes: valido.tamanhoMaximoBytes,
    sensivel: valido.sensivel,
    multiplos: valido.multiplos,
    ordem: valido.ordem,
    ativo: valido.ativo,
  };
}

/**
 * Acrescenta um tipo ao catálogo.
 *
 * A chave é conferida contra o catálogo inteiro, inclusive tipo desativado: a
 * UNIQUE do banco também conta o inativo, e recusar antes dá mensagem de tela
 * em vez de erro de driver.
 */
export function criarTipoDocumento(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaCriacao,
  contexto: ContextoCatalogo,
): ResultadoCatalogo {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);

  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const chave = (limpar(entrada.chave) ?? '').toUpperCase().replace(/\s/g, '_');
  if (chave.length === 0) return recusar('chave_ausente', 'chave');
  if (chave.length < LIMITES_CATALOGO.chave.minimo) return recusar('chave_curta', 'chave');
  if (chave.length > LIMITES_CATALOGO.chave.maximo) return recusar('chave_longa', 'chave');
  if (!CHAVE_VALIDA.test(chave)) return recusar('chave_invalida', 'chave');

  const existente = db.one<{ id: string }>('SELECT id FROM tipos_documento WHERE chave = ?', [
    chave,
  ]);
  if (existente) return recusar('chave_em_uso', 'chave');

  const valido = validar(entrada, null);
  if (eRecusa(valido)) return valido;

  const id = novoId('tpd');
  const depois = paraTrilha(valido);

  db.transacao(() => {
    db.run(
      `INSERT INTO tipos_documento (
         id, chave, nome, descricao, obrigatoriedade, condicao, escopo,
         formatos_mime, tamanho_maximo_bytes, sensivel, multiplos, ordem, ativo,
         criado_em, atualizado_em, atualizado_por_user_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        chave,
        valido.nome,
        valido.descricao,
        valido.obrigatoriedade,
        valido.condicao,
        valido.escopo,
        JSON.stringify(valido.formatos),
        valido.tamanhoMaximoBytes,
        valido.sensivel,
        valido.multiplos,
        valido.ordem,
        valido.ativo,
        iso,
        iso,
        ctx.userId,
      ],
    );

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        // Configuração da plataforma, não dado de cliente: evento interno da
        // Flex, sem tenant (`organization_id` nulo em `audit_log`).
        organizationId: null,
        acao: ACAO_CATALOGO.criado,
        entidade: 'tipos_documento',
        entidadeId: id,
        antes: {},
        depois,
        // `tipoDocumento` e não `chave`: o redator do log trata todo campo que
        // contém "chave" como segredo, e a trilha gravaria `[redigido]` no
        // lugar do identificador do tipo. Mesma grafia de `analise.ts`.
        detalhe: { tipoDocumento: chave },
      },
      agora,
    );
  });

  return { ok: true, tipoId: id, chave, alterou: true };
}

/**
 * Altera um tipo existente. Campo ausente preserva.
 *
 * As duas regras que dependem de dado já gravado moram aqui, e não na
 * validação: desligar `multiplos` onde já há dois dossiês da mesma empresa, e
 * desativar tipo com pedido vivo.
 */
export function editarTipoDocumento(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEdicao,
  contexto: ContextoCatalogo,
): ResultadoCatalogo {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);

  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const atual = db.one<LinhaTipo>('SELECT * FROM tipos_documento WHERE id = ?', [entrada.tipoId]);
  if (!atual) return recusar('tipo_inexistente');

  // A tela devolve a chave junto; divergência é tentativa de renomear o que é
  // referência de pendência já aberta.
  const chaveEnviada = limpar(entrada.chave);
  if (chaveEnviada && chaveEnviada.toUpperCase() !== atual.chave) {
    return recusar('chave_imutavel', 'chave');
  }

  const valido = validar(entrada, atual);
  if (eRecusa(valido)) return valido;

  const uso = usoDoTipo(db, atual.id);

  if (atual.multiplos === 1 && valido.multiplos === 0 && uso.organizacoesComVarios > 0) {
    return recusar(
      'multiplos_em_uso',
      'multiplos',
      String(uso.organizacoesComVarios),
    );
  }

  if (atual.ativo === 1 && valido.ativo === 0 && uso.pendenciasVivas > 0) {
    return recusar('pendencia_viva', 'ativo', String(uso.pendenciasVivas));
  }

  const antes = paraTrilha({
    nome: atual.nome,
    descricao: atual.descricao,
    obrigatoriedade: atual.obrigatoriedade as Obrigatoriedade,
    condicao: atual.condicao,
    escopo: atual.escopo as EscopoDocumento,
    formatos: formatosDoTipo(atual),
    tamanhoMaximoBytes: atual.tamanho_maximo_bytes,
    sensivel: atual.sensivel,
    multiplos: atual.multiplos,
    ordem: atual.ordem,
    ativo: atual.ativo,
  });
  const depois = paraTrilha(valido);

  const alterou = Object.keys(depois).some(
    (campo) =>
      JSON.stringify(antes[campo as keyof typeof antes] ?? null) !==
      JSON.stringify(depois[campo as keyof typeof depois] ?? null),
  );

  if (!alterou) return { ok: true, tipoId: atual.id, chave: atual.chave, alterou: false };

  db.transacao(() => {
    db.run(
      `UPDATE tipos_documento
          SET nome = ?, descricao = ?, obrigatoriedade = ?, condicao = ?, escopo = ?,
              formatos_mime = ?, tamanho_maximo_bytes = ?, sensivel = ?, multiplos = ?,
              ordem = ?, ativo = ?, atualizado_em = ?, atualizado_por_user_id = ?
        WHERE id = ?`,
      [
        valido.nome,
        valido.descricao,
        valido.obrigatoriedade,
        valido.condicao,
        valido.escopo,
        JSON.stringify(valido.formatos),
        valido.tamanhoMaximoBytes,
        valido.sensivel,
        valido.multiplos,
        valido.ordem,
        valido.ativo,
        iso,
        ctx.userId,
        atual.id,
      ],
    );

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: null,
        acao: ACAO_CATALOGO.alterado,
        entidade: 'tipos_documento',
        entidadeId: atual.id,
        antes,
        depois,
        detalhe: { tipoDocumento: atual.chave },
      },
      agora,
    );
  });

  return { ok: true, tipoId: atual.id, chave: atual.chave, alterou: true };
}

/** Mensagem para a tela. Diz o que corrigir, sem jargão de banco nem de MIME. */
export function mensagemRecusaCatalogo(
  motivo: MotivoRecusaCatalogo,
  detalhe?: string,
): string {
  switch (motivo) {
    case 'tipo_inexistente':
      return 'Este tipo de documento não existe mais no catálogo.';
    case 'chave_ausente':
      return 'Informe o identificador do tipo.';
    case 'chave_invalida':
      return 'O identificador aceita letras maiúsculas, números e sublinhado, começando por letra.';
    case 'chave_curta':
      return `O identificador precisa de pelo menos ${LIMITES_CATALOGO.chave.minimo} caracteres.`;
    case 'chave_longa':
      return `O identificador pode ter no máximo ${LIMITES_CATALOGO.chave.maximo} caracteres.`;
    case 'chave_em_uso':
      return 'Já existe um tipo com este identificador, ativo ou desativado.';
    case 'chave_imutavel':
      return 'O identificador não muda: ele é a referência dos pedidos já enviados ao interessado.';
    case 'nome_ausente':
      return 'Informe o nome que o interessado vai ler.';
    case 'nome_curto':
      return `O nome precisa de pelo menos ${LIMITES_CATALOGO.nome.minimo} caracteres.`;
    case 'nome_longo':
      return `O nome pode ter no máximo ${LIMITES_CATALOGO.nome.maximo} caracteres.`;
    case 'descricao_longa':
      return `A descrição pode ter no máximo ${LIMITES_CATALOGO.descricao.maximo} caracteres.`;
    case 'obrigatoriedade_invalida':
      return 'Escolha entre obrigatório, condicional e opcional.';
    case 'condicao_ausente':
      return 'Documento condicional precisa dizer quando é exigido.';
    case 'condicao_curta':
      return `Escreva quando o documento é exigido, com pelo menos ${LIMITES_CATALOGO.condicao.minimo} caracteres.`;
    case 'condicao_longa':
      return `A condição pode ter no máximo ${LIMITES_CATALOGO.condicao.maximo} caracteres.`;
    case 'escopo_invalido':
      return 'Escolha se o documento é da empresa ou do representante.';
    case 'formatos_vazios':
      return 'Escolha pelo menos um formato de arquivo.';
    case 'formato_nao_verificavel':
      return `A plataforma não sabe conferir o conteúdo de ${detalhe ?? 'um dos formatos'}. Use PDF, JPG ou PNG.`;
    case 'tamanho_invalido':
      return 'O tamanho máximo tem de ser um número de bytes maior que zero.';
    case 'tamanho_acima_do_global':
      return `O tamanho máximo não pode passar do limite da plataforma (${detalhe ?? ''} bytes).`;
    case 'ordem_invalida':
      return `A ordem vai de ${LIMITES_CATALOGO.ordem.minimo} a ${LIMITES_CATALOGO.ordem.maximo}.`;
    case 'multiplos_em_uso':
      return 'Já existe empresa com mais de um arquivo deste tipo. Não é possível voltar a aceitar só um.';
    case 'pendencia_viva':
      return 'Há pedido deste documento em aberto com um interessado. Encerre o pedido antes de desativar o tipo.';
  }
}
