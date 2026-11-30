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
 * Cinco regras que este módulo não negocia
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
 * **desativar não abandona trabalho em curso.** Os leitores do cadastro e da
 * análise só enxergam tipo ativo (`tiposDeDocumento`), então desativar leva
 * embora o que está no meio do caminho: pendência que o interessado não teria
 * onde cumprir, e arquivo esperando análise que ninguém poderia mais decidir. A
 * desativação é recusada enquanto houver pedido `ABERTA`/`RESPONDIDA` ou dossiê
 * que não esteja aprovado. Documento aprovado não trava: ali a exigência está
 * cumprida e retirá-la do catálogo é decisão legítima da Flex.
 *
 * **só entra formato que a aplicação sabe conferir.** `validarArquivo` recusa
 * MIME sem assinatura conhecida; a lista vem de `formatosVerificaveis()`, lida
 * da mesma tabela de assinaturas que o envio consulta. Aceitar outro no
 * catálogo seria anunciar na tela um formato que o envio sempre recusaria.
 *
 * **rebaixar a sensibilidade é ato deliberado.** `acesso.ts` lê
 * `tipos_documento.sensivel` ao vivo, então tirar a marca declassifica de uma
 * vez todo arquivo já guardado daquele tipo, em todas as empresas. Com dossiê
 * existente, a alteração exige `confirmarDeclassificacao`.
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
  FORMATOS_MIME_PADRAO,
  OBRIGATORIEDADES,
  formatosDeJson,
  type EscopoDocumento,
  type Obrigatoriedade,
} from '../dominio/documentos.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { formatosVerificaveis, semControle } from './arquivo.ts';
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
  /**
   * Prazo de validade, em meses. Teto de 600 (50 anos): acima disso o prazo
   * não é prazo, e a automação `documento.validade` nunca chegaria ao marco.
   * O mínimo é 1 porque o CHECK da migração `108` já cobra `> 0`.
   */
  validadeMeses: { minimo: 1, maximo: 600 },
} as const;

/** Formato da chave: maiúscula, dígito e sublinhado, começando por letra. */
const CHAVE_VALIDA = /^[A-Z][A-Z0-9_]*$/;

/**
 * Formatos que a aplicação sabe conferir por assinatura de conteúdo.
 *
 * Vem de `arquivo.ts`, que é quem lê a tabela de assinaturas usada por
 * `validarArquivo`. Derivar da tabela de extensões deixaria as duas divergirem
 * sem ninguém notar.
 */
export const FORMATOS_VERIFICAVEIS = formatosVerificaveis();

/**
 * Chave normalizada: maiúscula, espaço virando sublinhado.
 *
 * Usada na criação **e** na edição. Fazer a normalização de um lado só
 * significava que a tela recebia `BALANCO_PATRIMONIAL`, devolvia a grafia
 * digitada pelo operador e ouvia "o identificador não muda".
 */
function normalizarChave(valor: string | null | undefined): string {
  return (limpar(valor) ?? '').toUpperCase().replace(/\s/g, '_');
}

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
  /**
   * Prazo de validade em meses. `null` significa "não vence" — é o padrão de
   * todo tipo nascido antes da migração `108`, e o que a automação
   * `documento.validade` lê para decidir se há o que avisar.
   */
  validadeMeses?: number | null;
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
  /**
   * Confirmação explícita para tirar a sensibilidade de um tipo que já tem
   * arquivo guardado. Sem ela a alteração é recusada: declassificar é ato
   * deliberado, não efeito colateral de salvar um formulário.
   */
  confirmarDeclassificacao?: boolean;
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
  | 'validade_invalida'
  | 'multiplos_em_uso'
  | 'pendencia_viva'
  | 'dossie_vivo'
  | 'declassificacao_nao_confirmada';

export type ResultadoCatalogo =
  | { ok: true; tipoId: string; chave: string; alterou: boolean }
  | { ok: false; motivo: MotivoRecusaCatalogo; campo?: string; detalhe?: string };

/** Quanto de dado real já depende de um tipo. Alimenta regra e tela. */
export type UsoDoTipo = {
  /** Dossiês vivos (não excluídos) do tipo, em qualquer empresa. */
  dossies: number;
  /**
   * Dossiês que ainda esperam algo: na fila de análise, recusados, com reenvio
   * pedido ou sem nenhuma versão. É o número que trava a desativação.
   */
  dossiesAguardando: number;
  /** Dossiês com título — só existem em tipo que aceita vários arquivos. */
  dossiesComTitulo: number;
  /** Empresas com mais de um dossiê do tipo. Informativo, para a tela. */
  organizacoesComVarios: number;
  /** Pedidos de complementação abertos ou respondidos apontando para o tipo. */
  pendenciasVivas: number;
};

type LinhaTipo = TipoDocumento;

function limpar(valor: string | null | undefined): string | null {
  if (valor === undefined || valor === null) return null;
  // `semControle` tira byte nulo e quebra de linha: o nome e a condição vão
  // para a tela do interessado, e byte de controle trunca texto em silêncio.
  const texto = semControle(valor).replace(/\s+/g, ' ').trim();
  return texto.length === 0 ? null : texto;
}

/** Lista crua de formatos gravada no tipo. */
export function formatosDoTipo(tipo: Pick<TipoDocumento, 'formatos_mime'>): string[] {
  return formatosDeJson(tipo.formatos_mime);
}

/**
 * Quanto de dado já depende do tipo, somando **todas** as empresas.
 *
 * É agregado deliberadamente cross-tenant: a pergunta que ele responde é da
 * Flex ("posso desativar esta exigência?"), não de um cliente. Por isso não
 * passa pelo repositório — `escopoDeDados` exigiria uma organização, e não há
 * uma — e por isso exige `catalogo_documento.gerenciar`: o número é agregado,
 * mas nenhum papel sem a permissão de configurar precisa dele. Nenhum dado de
 * empresa (razão social, nome de arquivo, título de dossiê) sai daqui: só
 * contagens.
 */
export function usoDoTipo(db: Banco, ctx: Contexto, tipoId: string): UsoDoTipo {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);

  const contar = (sql: string) => db.one<{ total: number }>(sql, [tipoId])?.total ?? 0;

  const dossies = contar(
    `SELECT count(*) AS total FROM documentos
      WHERE tipo_documento_id = ? AND excluido_em IS NULL`,
  );

  // Dossiê que ainda espera algo de alguém: versão sem decisão (fila de
  // análise), recusada ou com reenvio pedido, e também dossiê sem nenhuma
  // versão. Desativar o tipo faria esses desaparecerem das duas telas.
  const dossiesAguardando = contar(
    `SELECT count(*) AS total FROM documentos d
      WHERE d.tipo_documento_id = ? AND d.excluido_em IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM documento_versoes v
           WHERE v.documento_id = d.id AND v.atual = 1 AND v.decisao = 'APROVADO'
        )`,
  );

  // Dossiê com título só existe em tipo que aceita vários. É este o número que
  // trava desligar `multiplos`, e não "empresa com dois dossiês": com um só
  // dossiê titulado, o envio seguinte iria sem título, não encontraria o
  // existente e criaria um segundo dossiê num tipo que aceita um.
  const dossiesComTitulo = contar(
    `SELECT count(*) AS total FROM documentos
      WHERE tipo_documento_id = ? AND excluido_em IS NULL AND titulo IS NOT NULL`,
  );

  const organizacoesComVarios = contar(
    `SELECT count(*) AS total FROM (
       SELECT organization_id FROM documentos
        WHERE tipo_documento_id = ? AND excluido_em IS NULL
        GROUP BY organization_id
       HAVING count(*) > 1
     )`,
  );

  // A pendência aponta para a CHAVE do tipo, não para o id (ver tarefa 3.22).
  const pendenciasVivas = contar(
    `SELECT count(*) AS total FROM lead_pendencias p
       JOIN tipos_documento t ON t.chave = p.referencia
      WHERE t.id = ? AND p.tipo = 'DOCUMENTO'
        AND p.status IN ('ABERTA', 'RESPONDIDA')`,
  );

  return {
    dossies,
    dossiesAguardando,
    dossiesComTitulo,
    organizacoesComVarios,
    pendenciasVivas,
  };
}

/** O catálogo inteiro, ativo e inativo, com o uso de cada tipo. Para a tela. */
export function catalogoComUso(
  db: Banco,
  ctx: Contexto,
): Array<{ tipo: TipoDocumento; uso: UsoDoTipo }> {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);
  return tiposDeDocumento(db, { incluirInativos: true }).map((tipo) => ({
    tipo,
    uso: usoDoTipo(db, ctx, tipo.id),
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
  validadeMeses: number | null;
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
  // A string coagida é a que vale: valor que não é string passaria a
  // conferência por String(x) e seria gravado cru, estourando no driver.
  const obrigatoriedade = String(obrigatoriedadeBruta) as Obrigatoriedade;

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

  const escopoBruto =
    campos.escopo !== undefined ? campos.escopo : (atual?.escopo ?? 'EMPRESA');
  if (!(ESCOPOS_DOCUMENTO as readonly string[]).includes(String(escopoBruto))) {
    return recusar('escopo_invalido', 'escopo');
  }
  const escopo = String(escopoBruto) as EscopoDocumento;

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

  // Prazo de validade: ausente preserva, `null` apaga ("não vence"), inteiro
  // dentro da faixa vale. Mesma convenção do teto de tamanho.
  let validadeMeses: number | null;
  if (campos.validadeMeses === undefined) {
    validadeMeses = atual?.validade_meses ?? null;
  } else if (campos.validadeMeses === null) {
    validadeMeses = null;
  } else {
    if (
      !eInteiro(campos.validadeMeses) ||
      campos.validadeMeses < LIMITES_CATALOGO.validadeMeses.minimo ||
      campos.validadeMeses > LIMITES_CATALOGO.validadeMeses.maximo
    ) {
      return recusar('validade_invalida', 'validadeMeses');
    }
    validadeMeses = campos.validadeMeses;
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
    validadeMeses,
    sensivel: booleano(campos.sensivel, atual?.sensivel),
    multiplos: booleano(campos.multiplos, atual?.multiplos),
    ordem,
    ativo: booleano(campos.ativo, atual?.ativo ?? 1),
  };
}

function eRecusa(valor: Validado | Recusa): valor is Recusa {
  return 'ok' in valor && valor.ok === false;
}

/** O erro do driver é a UNIQUE de `tipos_documento.chave`? */
function eChaveDuplicada(erro: unknown): boolean {
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  return /UNIQUE constraint failed: tipos_documento\.chave/i.test(mensagem);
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
    validade_meses: valido.validadeMeses,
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

  try {
    db.transacao(() => {
      db.run(
        `INSERT INTO tipos_documento (
           id, chave, nome, descricao, obrigatoriedade, condicao, escopo,
           formatos_mime, tamanho_maximo_bytes, validade_meses, sensivel, multiplos,
           ordem, ativo, criado_em, atualizado_em, atualizado_por_user_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          valido.validadeMeses,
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
  } catch (erro) {
    // A conferência de chave acima é lê-então-escreve: duas criações da mesma
    // chave em paralelo passam as duas e a UNIQUE do banco derruba a segunda.
    // A garantia é do banco; aqui o erro de driver volta a ser a mesma recusa
    // com mensagem de tela, em vez de página de erro.
    if (eChaveDuplicada(erro)) return recusar('chave_em_uso', 'chave');
    throw erro;
  }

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

  // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264). Tudo o que esta função lê
  // decide a escrita: a linha de agora é a base do "campo ausente é campo
  // intocado" e o `antes` da trilha, e as contagens de uso (`pendenciasVivas`,
  // `dossiesAguardando`, `dossiesComTitulo`, `dossies`) são as travas que
  // recusam a edição. Lidas antes do `BEGIN`, duas edições simultâneas se
  // sobrescreviam — e a trilha da segunda comparava com o estado de dois
  // passos atrás, descrevendo um `valor_anterior` que ninguém substituiu. Pior:
  // pendência aberta ou documento enviado na janela entre a contagem e o
  // `UPDATE` deixava desativar um tipo com exigência viva, ou tirar a
  // sensibilidade de um tipo com arquivo guardado, sem a confirmação.
  return db.transacao<ResultadoCatalogo>(() => {
    const atual = db.one<LinhaTipo>('SELECT * FROM tipos_documento WHERE id = ?', [entrada.tipoId]);
    if (!atual) return recusar('tipo_inexistente');

    // A tela devolve a chave junto; divergência é tentativa de renomear o que é
    // referência de pendência já aberta.
    const chaveEnviada = entrada.chave === undefined ? null : normalizarChave(entrada.chave);
    if (chaveEnviada && chaveEnviada !== atual.chave) {
      return recusar('chave_imutavel', 'chave');
    }

    const valido = validar(entrada, atual);
    if (eRecusa(valido)) return valido;

    const uso = usoDoTipo(db, ctx, atual.id);

    // Dossiê titulado existe porque o tipo aceitava vários. Desligar `multiplos`
    // com um deles vivo faria o envio seguinte ignorar o dossiê titulado e criar
    // um segundo no tipo que passou a aceitar um só.
    if (atual.multiplos === 1 && valido.multiplos === 0 && uso.dossiesComTitulo > 0) {
      return recusar('multiplos_em_uso', 'multiplos', String(uso.dossiesComTitulo));
    }

    if (atual.ativo === 1 && valido.ativo === 0) {
      if (uso.pendenciasVivas > 0) {
        return recusar('pendencia_viva', 'ativo', String(uso.pendenciasVivas));
      }
      // Arquivo na fila de análise, recusado ou esperando reenvio sai das duas
      // telas quando o tipo é desativado: o Painel perde o que decidir e o
      // interessado perde onde enviar. Documento já aprovado, não — ali a
      // exigência está cumprida e retirá-la do catálogo é decisão legítima.
      if (uso.dossiesAguardando > 0) {
        return recusar('dossie_vivo', 'ativo', String(uso.dossiesAguardando));
      }
    }

    // Rebaixar a sensibilidade declassifica, de uma vez, todo arquivo já guardado
    // daquele tipo em todas as empresas: `acesso.ts` lê a coluna ao vivo, então
    // quem não podia abrir passa a poder. A alteração fica na trilha, mas não
    // pode acontecer por descuido de formulário.
    if (atual.sensivel === 1 && valido.sensivel === 0 && uso.dossies > 0) {
      if (entrada.confirmarDeclassificacao !== true) {
        return recusar('declassificacao_nao_confirmada', 'sensivel', String(uso.dossies));
      }
    }

    const antes = paraTrilha({
      nome: atual.nome,
      descricao: atual.descricao,
      obrigatoriedade: atual.obrigatoriedade as Obrigatoriedade,
      condicao: atual.condicao,
      escopo: atual.escopo as EscopoDocumento,
      formatos: formatosDoTipo(atual),
      tamanhoMaximoBytes: atual.tamanho_maximo_bytes,
      validadeMeses: atual.validade_meses ?? null,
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

    db.run(
      `UPDATE tipos_documento
          SET nome = ?, descricao = ?, obrigatoriedade = ?, condicao = ?, escopo = ?,
              formatos_mime = ?, tamanho_maximo_bytes = ?, validade_meses = ?,
              sensivel = ?, multiplos = ?,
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
        valido.validadeMeses,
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

    return { ok: true, tipoId: atual.id, chave: atual.chave, alterou: true };
  });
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
    case 'validade_invalida':
      return `O prazo de validade é um número inteiro de meses, de ${LIMITES_CATALOGO.validadeMeses.minimo} a ${LIMITES_CATALOGO.validadeMeses.maximo}. Deixe em branco se o documento não vence.`;
    case 'ordem_invalida':
      return `A ordem vai de ${LIMITES_CATALOGO.ordem.minimo} a ${LIMITES_CATALOGO.ordem.maximo}.`;
    case 'multiplos_em_uso':
      return 'Já existe empresa com mais de um arquivo deste tipo. Não é possível voltar a aceitar só um.';
    case 'pendencia_viva':
      return 'Há pedido deste documento em aberto com um interessado. Encerre o pedido antes de desativar o tipo.';
    case 'dossie_vivo':
      return `Há ${detalhe ?? 'um'} arquivo deste tipo esperando análise ou reenvio. Decida esses arquivos antes de desativar o tipo.`;
    case 'declassificacao_nao_confirmada':
      return `Este tipo já tem ${detalhe ?? 'arquivo'} documento(s) guardado(s) como sensíveis. Tirar a sensibilidade libera todos eles para quem só tem permissão de ler documento comum — confirme para continuar.`;
  }
}
