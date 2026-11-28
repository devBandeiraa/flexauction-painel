/**
 * Contatos da empresa na Central: administrativo, financeiro e técnico
 * (seção 5.2, terceiro item).
 *
 * ---------------------------------------------------------------------------
 * Qual linha esta tela mantém
 * ---------------------------------------------------------------------------
 * `organization_contatos` — a ficha do cliente, o que vale **hoje** —, e não
 * `lead_contatos`, que é o que o interessado declarou num cadastro e fica
 * congelado. A distinção é a mesma de `meu-cadastro.ts`: a empresa troca de
 * pessoa no financeiro sem reescrever o cadastro de 2026, e a cópia feita na
 * promoção a cliente (`gestao-cliente.ts`) é o único ponto em que os dois
 * lados se encontram.
 *
 * ---------------------------------------------------------------------------
 * Três papéis, e os outros
 * ---------------------------------------------------------------------------
 * A empresa mantém os três que a seção 5.2 nomeia. `REPRESENTANTE_LEGAL` fica
 * de fora porque é dado sob conferência da Flex (tarefa 4.4), e `COMERCIAL`
 * porque é quem a equipe da Flex procura, preenchido por ela na ficha. Os dois
 * aparecem aqui em leitura, quando existem, para a tela não dar a entender que
 * a empresa não tem contato nenhum além destes três. `OUTRO` entra na mesma
 * lista de leitura.
 *
 * O papel é um só por empresa — é o que o índice único de `011_clientes.sql`
 * garante no banco —, então a tela não tem lista nem botão de adicionar: tem
 * três lugares, cada um com uma pessoa ou vazio. Esvaziar é exclusão lógica:
 * quem já foi o contato financeiro continua existindo para a trilha.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252): escopo
 * `CLIENTE` — a equipe da Flex tem os contatos na ficha do cliente, no Painel —
 * mais `cadastro.ler` para ler e `cadastro.editar` para gravar, as mesmas
 * chaves da ficha da empresa, porque é o mesmo cadastro visto por outro
 * ângulo. Nome, e-mail e telefone de pessoa não saem daqui sem isso. O recorte
 * por empresa é do repositório, e a organização vem da sessão.
 */
import { exigirEscopo } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { novoId } from '../dominio/id.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
  apenasDigitos,
  formatarTelefone,
  normalizarTelefone,
  telefoneValido,
} from '../dominio/documentos-br.ts';
import { eEnderecoPlausivel } from '../integracoes/email/porta.ts';
import { exigirLeituraDeCadastro, podeEditarCadastro } from '../cadastro/guardas.ts';
import {
  LIMITE_CONTATO,
  TIPOS_CONTATO_CENTRAL,
  type TipoContatoCentral,
} from './contatos-tipos.ts';

export {
  CAMPO_CONTATO,
  LIMITE_CONTATO,
  ROTULO_CONTATO_CENTRAL,
  TIPOS_CONTATO_CENTRAL,
  type TipoContatoCentral,
} from './contatos-tipos.ts';

export const ACAO_CONTATO = {
  salvo: 'central.contato.salvo',
  removido: 'central.contato.removido',
} as const;

const ENTIDADE = 'organization_contatos';

/** Colunas que a empresa mantém, com o rótulo que a trilha mostra. */
const CAMPOS_CONTATO = [
  { coluna: 'nome', rotulo: 'Nome' },
  { coluna: 'email', rotulo: 'E-mail' },
  { coluna: 'telefone', rotulo: 'Telefone' },
  { coluna: 'cargo', rotulo: 'Cargo' },
  { coluna: 'observacao', rotulo: 'Observação' },
] as const;

const ROTULO_POR_COLUNA: Record<string, string> = Object.fromEntries(
  CAMPOS_CONTATO.map((c) => [c.coluna, c.rotulo]),
);

const ROTULO_PAPEL_CENTRAL: Record<TipoContatoCentral, string> = {
  ADMINISTRATIVO: 'Administrativo',
  FINANCEIRO: 'Financeiro',
  TECNICO: 'Técnico',
};

/** Papéis que esta tela mostra em leitura, porque não são dela. */
const ROTULO_OUTRO_PAPEL: Record<string, string> = {
  REPRESENTANTE_LEGAL: 'Representante legal',
  COMERCIAL: 'Comercial',
  OUTRO: 'Outro contato',
};

function eTipoDaCentral(valor: unknown): valor is TipoContatoCentral {
  return typeof valor === 'string' && (TIPOS_CONTATO_CENTRAL as readonly string[]).includes(valor);
}

/** Rótulo de um papel, seja dos três da Central ou dos de leitura. */
export function rotuloDoPapel(tipo: string): string {
  if (eTipoDaCentral(tipo)) return ROTULO_PAPEL_CENTRAL[tipo];
  return ROTULO_OUTRO_PAPEL[tipo] ?? 'Outro contato';
}

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

export type EntradaContato = {
  tipo: string;
  nome: string;
  email: string;
  telefone: string;
  cargo: string;
  observacao: string;
};

export type CampoDoContato = 'tipo' | 'nome' | 'email' | 'telefone' | 'cargo' | 'observacao';
export type ErrosContato = Partial<Record<CampoDoContato, string>>;

function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

/** Texto de parágrafo: mantém a quebra de linha, corta espaço de sobra. */
function limparTexto(valor: unknown): string {
  return typeof valor === 'string'
    ? valor
        .split('\n')
        .map((linha) => linha.trim().replace(/[ \t]+/g, ' '))
        .join('\n')
        .trim()
    : '';
}

function nuloSeVazio(valor: string): string | null {
  return valor === '' ? null : valor;
}

/**
 * Valida o contato enviado e devolve os valores prontos para gravar.
 *
 * As regras são as do passo da empresa no cadastro (seção 4.3), de propósito:
 * é o mesmo dado, e divergir faria o cadastro aceitar um telefone que a Central
 * recusa. Um canal basta — exigir e-mail e telefone travaria quem só tem um —,
 * e o papel é conferido contra a lista, nunca aceito como veio da requisição.
 */
export function validarContato(entrada: EntradaContato): {
  erros: ErrosContato;
  tipo: TipoContatoCentral | null;
  valores: Record<string, string | null>;
} {
  const erros: ErrosContato = {};

  const tipo = eTipoDaCentral(entrada.tipo) ? entrada.tipo : null;
  if (tipo === null) erros.tipo = 'Escolha o tipo de contato.';

  const nome = limpar(entrada.nome);
  if (nome === '') erros.nome = 'Informe o nome do contato.';
  else if (nome.length > LIMITE_CONTATO.nome) {
    erros.nome = `Use até ${LIMITE_CONTATO.nome} caracteres.`;
  }

  const email = limpar(entrada.email).toLowerCase();
  const telefone = limpar(entrada.telefone);

  if (email === '' && apenasDigitos(telefone) === '') {
    erros.email = 'Informe e-mail ou telefone deste contato.';
  }
  if (email !== '' && (email.length > LIMITE_CONTATO.email || !eEnderecoPlausivel(email))) {
    erros.email = 'Esse e-mail não parece válido.';
  }
  if (apenasDigitos(telefone) !== '' && !telefoneValido(telefone)) {
    erros.telefone = 'Confira o telefone: use DDD e número, como (41) 3333-4444.';
  }

  const cargo = limpar(entrada.cargo);
  if (cargo.length > LIMITE_CONTATO.cargo) {
    erros.cargo = `Use até ${LIMITE_CONTATO.cargo} caracteres.`;
  }

  const observacao = limparTexto(entrada.observacao);
  if (observacao.length > LIMITE_CONTATO.observacao) {
    erros.observacao = `Use até ${LIMITE_CONTATO.observacao} caracteres.`;
  }

  return {
    erros,
    tipo,
    valores: {
      nome,
      email: nuloSeVazio(email),
      telefone: apenasDigitos(telefone) === '' ? null : normalizarTelefone(telefone),
      cargo: nuloSeVazio(cargo),
      observacao: nuloSeVazio(observacao),
    },
  };
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type ContatoDaEmpresa = {
  nome: string;
  email: string | null;
  /** Já formatado para a leitura: o banco guarda só dígitos. */
  telefone: string | null;
  /** O mesmo telefone em dígitos, para o formulário devolver o que foi salvo. */
  telefoneCru: string | null;
  cargo: string | null;
  observacao: string | null;
  /** `true` quando a linha nasceu do cadastro, na promoção a cliente. */
  doCadastro: boolean;
};

export type ContatoSoLeitura = ContatoDaEmpresa & { papel: string };

export type ItemDoHistoricoDeContato = {
  id: string;
  quando: string;
  /** Papel da linha tocada, ou `null` quando o contato já não existe. */
  papel: string | null;
  /** Rótulo do campo, ou `null` na remoção, que é do contato inteiro. */
  campo: string | null;
  de: string | null;
  para: string | null;
  removido: boolean;
  autor: string | null;
};

export type MeusContatos = {
  podeEditar: boolean;
  /** Um lugar por papel: a pessoa de agora, ou `null` quando está vazio. */
  gerenciaveis: Record<TipoContatoCentral, ContatoDaEmpresa | null>;
  /** Representante legal, comercial e outros — leitura, não são desta tela. */
  outros: ContatoSoLeitura[];
  historico: ItemDoHistoricoDeContato[];
  historicoTotal: number;
};

type LinhaContato = {
  id: string;
  tipo: string;
  nome: string;
  email: string | null;
  telefone: string | null;
  cargo: string | null;
  observacao: string | null;
  origem_lead_contato_id: string | null;
};

const COLUNAS_CONTATO: readonly string[] = [
  'id',
  'tipo',
  'nome',
  'email',
  'telefone',
  'cargo',
  'observacao',
  'origem_lead_contato_id',
];

function paraLeitura(linha: LinhaContato): ContatoDaEmpresa {
  return {
    nome: linha.nome,
    email: linha.email,
    telefone: linha.telefone === null ? null : formatarTelefone(linha.telefone),
    telefoneCru: linha.telefone,
    cargo: linha.cargo,
    observacao: linha.observacao,
    doCadastro: linha.origem_lead_contato_id !== null,
  };
}

/**
 * Os contatos da empresa da sessão: os três que ela mantém e os de leitura.
 * Uma consulta só, recortada pelo repositório.
 */
export function meusContatos(db: Banco, ctx: Contexto): MeusContatos {
  exigirEscopo(ctx, 'CLIENTE');
  exigirLeituraDeCadastro(ctx);

  const linhas = repositorio(db, ctx).lista<LinhaContato>(ENTIDADE, {
    colunas: COLUNAS_CONTATO,
    ordem: { coluna: 'tipo' },
  });

  const gerenciaveis = {} as Record<TipoContatoCentral, ContatoDaEmpresa | null>;
  for (const tipo of TIPOS_CONTATO_CENTRAL) gerenciaveis[tipo] = null;

  const outros: ContatoSoLeitura[] = [];
  for (const linha of linhas) {
    if (eTipoDaCentral(linha.tipo)) {
      gerenciaveis[linha.tipo] = paraLeitura(linha);
      continue;
    }
    outros.push({
      papel: ROTULO_OUTRO_PAPEL[linha.tipo] ?? 'Outro contato',
      ...paraLeitura(linha),
    });
  }

  return {
    podeEditar: podeEditarCadastro(ctx),
    gerenciaveis,
    outros,
    historico: historicoDeContatos(db, ctx),
    historicoTotal: totalDoHistoricoDeContatos(db, ctx),
  };
}

function parametrosDoHistorico(ctx: Contexto): Parametro[] {
  return [orgIdObrigatorio(ctx), ACAO_CONTATO.salvo, ACAO_CONTATO.removido];
}

/**
 * Quantas alterações de contato a empresa já fez.
 *
 * Mesmo recorte da listagem — total maior que o conjunto listado faria a tela
 * prometer linha que ela nunca mostraria.
 */
export function totalDoHistoricoDeContatos(db: Banco, ctx: Contexto): number {
  exigirEscopo(ctx, 'CLIENTE');
  exigirLeituraDeCadastro(ctx);

  const linha = repositorio(db, ctx).consultaCrua<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM audit_log
      WHERE organization_id = ?
        AND acao IN (?, ?)`,
    parametrosDoHistorico(ctx),
    { tabela: 'audit_log' },
  )[0];

  return Number(linha?.total ?? 0);
}

/**
 * Histórico das alterações de contato (seção 5.2, "consultar histórico").
 *
 * Lê `audit_log`, e pelo mesmo motivo de `historicoDoMeuCadastro`: o que sai
 * daqui não é a trilha, é **um recorte dela** — só a organização da sessão, só
 * as duas ações desta tela, sem ação interna da Flex e sem e-mail nem IP de
 * ator. Quem pode ver o contato de hoje pode ver de onde ele veio.
 *
 * O papel vem do `JOIN` com a linha tocada, e não de um campo da trilha: o
 * papel é a identidade do contato e não muda numa linha. A junção repete o
 * recorte por empresa (`c.organization_id = a.organization_id`) para que nem
 * um `entidade_id` trocado à mão traga contato de outra empresa.
 */
export function historicoDeContatos(
  db: Banco,
  ctx: Contexto,
  limite = 20,
): ItemDoHistoricoDeContato[] {
  exigirEscopo(ctx, 'CLIENTE');
  exigirLeituraDeCadastro(ctx);

  const linhas = repositorio(db, ctx).consultaCrua<{
    id: string;
    ocorrido_em: string;
    acao: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_nome: string | null;
    tipo: string | null;
  }>(
    `SELECT a.id, a.ocorrido_em, a.acao, a.campo, a.valor_anterior, a.valor_novo,
            a.ator_nome, c.tipo
       FROM audit_log a
       LEFT JOIN organization_contatos c
         ON c.id = a.entidade_id AND c.organization_id = a.organization_id
      WHERE a.organization_id = ?
        AND a.acao IN (?, ?)
      ORDER BY a.ocorrido_em DESC, a.id DESC
      LIMIT ?`,
    [...parametrosDoHistorico(ctx), limite],
    { tabela: 'audit_log' },
  );

  return linhas.map((linha) => {
    const removido = linha.acao === ACAO_CONTATO.removido;
    return {
      id: String(linha.id),
      quando: String(linha.ocorrido_em),
      papel: linha.tipo === null ? null : rotuloDoPapel(String(linha.tipo)),
      campo: removido ? null : (ROTULO_POR_COLUNA[String(linha.campo)] ?? String(linha.campo)),
      de: linha.valor_anterior ?? null,
      para: linha.valor_novo ?? null,
      removido,
      autor: linha.ator_nome ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type MotivoRecusaContato =
  | 'sem_permissao'
  | 'tipo_desconhecido'
  | 'sem_contato'
  | 'invalido';

export const MENSAGEM_RECUSA_CONTATO: Record<MotivoRecusaContato, string> = {
  sem_permissao:
    'Seu perfil não altera os contatos da empresa. Fale com quem administra a conta da sua empresa na Central.',
  tipo_desconhecido: 'Esse tipo de contato não existe por aqui.',
  sem_contato:
    'Esse contato já não está preenchido. Recarregue a página para ver como ele está agora.',
  invalido: 'Confira os campos marcados.',
};

export type ResultadoContato =
  | { ok: true; papel: string; criado: boolean; removido: boolean; alterados: string[] }
  | { ok: false; motivo: MotivoRecusaContato; erros?: ErrosContato };

export type ContextoDeEscritaContato = { ator: Ator; origem: Origem };

function contatoVigente(
  db: Banco,
  ctx: Contexto,
  tipo: TipoContatoCentral,
): LinhaContato | undefined {
  return repositorio(db, ctx).lista<LinhaContato>(ENTIDADE, {
    colunas: COLUNAS_CONTATO,
    onde: 'tipo = ?',
    parametros: [tipo],
    limite: 1,
  })[0];
}

/**
 * Grava o contato de um papel e registra a trilha na mesma transação.
 *
 * Cria quando o papel está vazio e atualiza quando já tem gente — nunca duas
 * linhas vivas no mesmo papel, que é o que o índice único cobra no banco. A
 * leitura do valor anterior acontece **dentro** da transação: entre o render e
 * o envio, outra aba pode ter preenchido o mesmo papel, e ler antes faria o
 * `INSERT` esbarrar no índice com erro de banco em vez de atualizar a linha.
 *
 * `registrarAlteracao` grava uma linha por campo que mudou de fato, com valor
 * anterior e valor novo (seção 8). Gravação que não muda nada devolve
 * `alterados: []`, e a tela diz isso em vez de confirmar o que não houve.
 */
export function salvarContato(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaContato,
  { ator, origem }: ContextoDeEscritaContato,
): ResultadoContato {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const { erros, tipo, valores } = validarContato(entrada);
  if (tipo === null) return { ok: false, motivo: 'tipo_desconhecido' };
  if (Object.keys(erros).length > 0) return { ok: false, motivo: 'invalido', erros };

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);
  const iso = new Date().toISOString();

  return db.transacao<ResultadoContato>(() => {
    const existente = contatoVigente(db, ctx, tipo);

    const anterior: Record<string, unknown> = {};
    for (const campo of CAMPOS_CONTATO) {
      const valor = existente
        ? (existente[campo.coluna as keyof LinhaContato] as string | null)
        : null;
      anterior[campo.coluna] = valor ?? null;
    }

    const dados: Record<string, Parametro> = {
      ...(valores as Record<string, Parametro>),
      atualizado_em: iso,
    };

    let id: string;
    if (existente) {
      id = existente.id;
      repo.atualizar(ENTIDADE, id, dados);
    } else {
      id = repo.inserir(ENTIDADE, {
        id: novoId('oct'),
        tipo,
        ...dados,
        criado_em: iso,
      });
    }

    const ids = registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_CONTATO.salvo,
      entidade: ENTIDADE,
      entidadeId: id,
      antes: anterior,
      depois: valores,
      campos: CAMPOS_CONTATO.map((c) => c.coluna),
    });

    const alterados = CAMPOS_CONTATO.filter(
      (campo) => (anterior[campo.coluna] ?? null) !== (valores[campo.coluna] ?? null),
    ).map((campo) => campo.rotulo);

    // `ids` e `alterados` contam a mesma coisa por dois caminhos; divergência
    // aqui seria trilha incompleta, e é melhor falhar do que gravar torto.
    if (ids.length !== alterados.length) {
      throw new Error('Trilha e alteração divergiram ao gravar o contato da empresa.');
    }

    return {
      ok: true,
      papel: ROTULO_PAPEL_CENTRAL[tipo],
      criado: !existente,
      removido: false,
      alterados,
    };
  });
}

/**
 * Esvazia um papel, por exclusão lógica, e registra a remoção.
 *
 * Exclusão lógica e não `DELETE`: quem já foi o contato financeiro continua
 * existindo para a trilha, e o índice único só conta linha viva — o papel fica
 * livre para a próxima pessoa na mesma hora.
 */
export function removerContato(
  db: Banco,
  ctx: Contexto,
  tipoBruto: string,
  { ator, origem }: ContextoDeEscritaContato,
): ResultadoContato {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };
  if (!eTipoDaCentral(tipoBruto)) return { ok: false, motivo: 'tipo_desconhecido' };
  const tipo: TipoContatoCentral = tipoBruto;

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);
  const iso = new Date().toISOString();

  return db.transacao<ResultadoContato>(() => {
    const existente = contatoVigente(db, ctx, tipo);
    if (!existente) return { ok: false, motivo: 'sem_contato' };

    repo.atualizar(ENTIDADE, existente.id, { excluido_em: iso, atualizado_em: iso });

    registrarEvento(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_CONTATO.removido,
      entidade: ENTIDADE,
      entidadeId: existente.id,
      campo: tipo,
      valorAnterior: { nome: existente.nome, email: existente.email },
      valorNovo: null,
    });

    return {
      ok: true,
      papel: ROTULO_PAPEL_CENTRAL[tipo],
      criado: false,
      removido: true,
      alterados: [],
    };
  });
}
