/**
 * Pedido de alteração de dado sensível (seção 5.2, segundo item; tarefa 4.4).
 *
 * Um módulo para os dois lados, de propósito. A empresa pede na Central, a
 * equipe decide no Painel, e as duas metades compartilham a invariante que dá
 * sentido à tela: **só a aprovação move o valor da ficha**. Separar em dois
 * arquivos seria convidar a segunda metade a gravar `organizations` por outro
 * caminho, sem a trilha que a primeira promete.
 *
 * ---------------------------------------------------------------------------
 * As quatro regras que este módulo não negocia
 * ---------------------------------------------------------------------------
 *
 * **pedir não altera nada.** `solicitarAlteracao` escreve uma linha em
 * `solicitacoes_cadastrais` e mais nada. A ficha da empresa só muda dentro de
 * `decidirSolicitacao`, no ramo da aprovação.
 *
 * **um pedido pendente por campo.** Conferido dentro da transação e garantido
 * pelo índice único parcial da migração 017: dois pedidos abertos para o mesmo
 * campo deixariam o valor final na mão da ordem de aprovação.
 *
 * **a aprovação é um ato só.** O UPDATE da ficha, o UPDATE do pedido, a trilha
 * da alteração (com valor anterior e valor novo) e o evento da decisão estão
 * na mesma transação. Se qualquer um falhar, nenhum sobrevive.
 *
 * **o chão pode ter se movido.** Entre o pedido e a decisão, a ficha pode ter
 * mudado por outro caminho. A leitura devolve o valor de **agora** ao lado do
 * valor que o pedido viu, e a trilha registra a passagem real — não a que o
 * pedido imaginava. Quem aprova vê a diferença na tela antes de decidir.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252). A chave
 * depende da porta: a empresa pede com `cadastro.solicitar_alteracao` (área
 * CENTRAL) e lê com `cadastro.ler`; a equipe lê com `cliente.ler` e decide com
 * `cliente.editar` (área PAINEL). O recorte por empresa é do repositório, que
 * recusa consulta a tabela multiempresa sem filtro.
 */
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { novoId } from '../dominio/id.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import {
  CAMPOS_SENSIVEIS,
  eCampoSensivel,
  rotuloSensivel,
  validarJustificativa,
  validarMotivoDecisao,
  validarValorSensivel,
  valorSensivelLegivel,
  type CampoSensivel,
} from './dados-sensiveis.ts';

const TABELA = 'solicitacoes_cadastrais';
const FICHA = 'organizations';

/** Verbos da trilha, no padrão `entidade.acao`. */
export const ACAO_SOLICITACAO = {
  pedida: 'cadastro.solicitacao.pedida',
  cancelada: 'cadastro.solicitacao.cancelada',
  aprovada: 'cadastro.solicitacao.aprovada',
  recusada: 'cadastro.solicitacao.recusada',
  /** A alteração da ficha que a aprovação produz. */
  aplicada: 'cadastro.dado_sensivel.alterado',
} as const;

export type StatusSolicitacao = 'PENDENTE' | 'APROVADA' | 'RECUSADA' | 'CANCELADA';

export type EscritaSolicitacao = { ator: Ator; origem: Origem; agora?: Date };

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type Solicitacao = {
  id: string;
  campo: CampoSensivel;
  rotulo: string;
  status: StatusSolicitacao;
  /** O valor que a empresa pediu, já com máscara quando é CNPJ. */
  valorSolicitado: string;
  /** O que valia quando o pedido foi feito. */
  valorAnterior: string | null;
  /** O que vale agora na ficha. Pendente, é com ele que a decisão compara. */
  valorAtual: string | null;
  /** A ficha mudou entre o pedido e agora? Só interessa enquanto pendente. */
  fichaMudou: boolean;
  justificativa: string | null;
  solicitadoPor: string;
  solicitadoEm: string;
  decididoPor: string | null;
  decididoEm: string | null;
  motivoDecisao: string | null;
};

const COLUNAS: readonly string[] = [
  'id',
  'campo',
  'status',
  'valor_anterior',
  'valor_solicitado',
  'justificativa',
  'solicitado_por_nome',
  'solicitado_em',
  'decidido_por_nome',
  'decidido_em',
  'motivo_decisao',
];

function texto(valor: unknown): string | null {
  if (typeof valor === 'string') return valor === '' ? null : valor;
  if (typeof valor === 'number' || typeof valor === 'bigint') return String(valor);
  return null;
}

/** Qual chave de leitura vale para esta sessão. */
function exigirLeitura(ctx: Contexto): void {
  exigirPermissao(ctx, ctx.escopo === 'FLEX' ? 'cliente.ler' : 'cadastro.ler');
}

/** Pode pedir alteração? Para a tela decidir o que desenhar. */
export function podeSolicitarAlteracao(ctx: Contexto): boolean {
  return ctx.escopo === 'CLIENTE' && pode(ctx, 'cadastro.solicitar_alteracao');
}

/**
 * Os pedidos de uma empresa, do mais recente ao mais antigo.
 *
 * Serve às duas telas com o mesmo recorte: esta tabela não tem coluna interna
 * da equipe, então não há o que esconder do cliente — o que a Flex escreve
 * aqui (o motivo da decisão) é justamente o que ele precisa ler.
 *
 * `organizacao` é obrigatória para sessão da Flex, que não tem empresa própria,
 * e ignorada na da Central, onde ela vem da sessão: `escopoDeDados` levanta
 * `AcessoCruzadoError` se a requisição pedir outra.
 */
export function solicitacoesDaEmpresa(
  db: Banco,
  ctx: Contexto,
  organizacao?: string | null,
  limite = 50,
): Solicitacao[] {
  exigirLeitura(ctx);

  const repo = repositorio(db, ctx);
  const orgId = escopoDeDados(ctx, organizacao);

  const ficha = repo.um(FICHA, orgId, {
    colunas: CAMPOS_SENSIVEIS.map((c) => c.coluna),
    organizacao,
  });

  const linhas = repo.lista(TABELA, {
    colunas: COLUNAS,
    ordem: { coluna: 'solicitado_em', direcao: 'desc' },
    limite,
    organizacao,
  });

  return linhas.map((linha) => {
    const campo = String(linha.campo) as CampoSensivel;
    const anterior = texto(linha.valor_anterior);
    const atual = texto(ficha?.[campo] ?? null);
    const status = String(linha.status) as StatusSolicitacao;

    return {
      id: String(linha.id),
      campo,
      rotulo: rotuloSensivel(campo),
      status,
      valorSolicitado: valorSensivelLegivel(campo, texto(linha.valor_solicitado)) ?? '—',
      valorAnterior: valorSensivelLegivel(campo, anterior),
      valorAtual: valorSensivelLegivel(campo, atual),
      fichaMudou: status === 'PENDENTE' && (anterior ?? null) !== (atual ?? null),
      justificativa: texto(linha.justificativa),
      solicitadoPor: String(linha.solicitado_por_nome),
      solicitadoEm: String(linha.solicitado_em),
      decididoPor: texto(linha.decidido_por_nome),
      decididoEm: texto(linha.decidido_em),
      motivoDecisao: texto(linha.motivo_decisao),
    };
  });
}

// ---------------------------------------------------------------------------
// Escrita: o pedido da empresa
// ---------------------------------------------------------------------------

export type MotivoRecusaPedido =
  | 'sem_permissao'
  | 'campo_invalido'
  | 'valor_invalido'
  | 'justificativa_invalida'
  | 'ja_pendente'
  | 'igual_ao_atual'
  | 'cadastro_em_preenchimento'
  | 'sem_ficha';

export const MENSAGEM_RECUSA_PEDIDO: Record<MotivoRecusaPedido, string> = {
  sem_permissao:
    'Seu perfil não pede alteração destes dados. Fale com quem administra a conta da sua empresa na Central.',
  campo_invalido: 'Escolha qual dado você quer alterar.',
  valor_invalido: 'Confira o novo valor.',
  justificativa_invalida: 'Confira a justificativa.',
  ja_pendente:
    'Já existe um pedido em análise para esse dado. Cancele o pedido aberto para enviar outro.',
  igual_ao_atual: 'O valor que você pediu é o que já está registrado.',
  cadastro_em_preenchimento:
    'Seu cadastro ainda está em preenchimento, e lá estes dados você altera sozinho. Edite-os no cadastro — depois do envio, a alteração passa a ser pedido.',
  sem_ficha: 'Não encontramos o registro da sua empresa. Fale com a nossa equipe.',
};

export type EntradaPedido = { campo: unknown; valor: unknown; justificativa: unknown };

export type ResultadoPedido =
  | { ok: true; id: string; rotulo: string }
  | { ok: false; motivo: MotivoRecusaPedido; campos?: Record<string, string> };

/**
 * Registra o pedido da empresa. Não altera a ficha.
 *
 * A conferência do pedido pendente é feita **dentro** da transação: entre
 * abrir a tela e enviar o formulário, outra aba pode ter aberto o pedido que
 * esta tela não viu. O índice único da migração é a segunda linha de defesa.
 */
export function solicitarAlteracao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaPedido,
  { ator, origem, agora = new Date() }: EscritaSolicitacao,
): ResultadoPedido {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeSolicitarAlteracao(ctx)) return { ok: false, motivo: 'sem_permissao' };

  if (!eCampoSensivel(entrada.campo)) return { ok: false, motivo: 'campo_invalido' };
  const campo = entrada.campo;

  const valor = validarValorSensivel(campo, entrada.valor);
  if (!valor.ok) return { ok: false, motivo: 'valor_invalido', campos: { valor: valor.erro } };

  const justificativa = validarJustificativa(entrada.justificativa);
  if (!justificativa.ok) {
    return {
      ok: false,
      motivo: 'justificativa_invalida',
      campos: { justificativa: justificativa.erro },
    };
  }

  const orgId = escopoDeDados(ctx);
  const repo = repositorio(db, ctx);
  const quando = agora.toISOString();

  return db.transacao<ResultadoPedido>(() => {
    const ficha = repo.um(FICHA, orgId, { colunas: [campo] });
    if (!ficha) return { ok: false, motivo: 'sem_ficha' };

    // Um lugar por vez para editar (D-284). Enquanto há cadastro em rascunho,
    // razão social, CNPJ e representante são campos do próprio formulário do
    // cadastro: pedir aprovação de um valor que a empresa muda sozinha, na
    // mesma hora, em outra tabela, é pedir à equipe que decida sobre algo que
    // já mudou. Conferido **dentro** da transação, porque entre abrir a tela e
    // enviar o formulário o cadastro pode ter voltado a rascunho em outra aba.
    const rascunho = repo.contar('leads', { onde: 'status = ?', parametros: ['RASCUNHO'] });
    if (rascunho > 0) return { ok: false, motivo: 'cadastro_em_preenchimento' };

    const atual = texto(ficha[campo]);
    if (atual === valor.valor) return { ok: false, motivo: 'igual_ao_atual' };

    const pendentes = repo.contar(TABELA, {
      onde: 'status = ? AND campo = ?',
      parametros: ['PENDENTE', campo],
    });
    if (pendentes > 0) return { ok: false, motivo: 'ja_pendente' };

    const id = novoId('slc');
    repo.inserir(TABELA, {
      id,
      organization_id: orgId,
      campo,
      valor_anterior: atual,
      valor_solicitado: valor.valor,
      justificativa: justificativa.valor,
      status: 'PENDENTE',
      solicitado_por: ctx.userId,
      solicitado_por_nome: ator.nome ?? 'Usuário da empresa',
      solicitado_em: quando,
      criado_em: quando,
      atualizado_em: quando,
    });

    registrarEvento(
      db,
      {
        ator,
        origem,
        organizationId: orgId,
        acao: ACAO_SOLICITACAO.pedida,
        entidade: TABELA,
        entidadeId: id,
        campo,
        valorAnterior: atual,
        valorNovo: valor.valor,
        detalhe: { justificativa: justificativa.valor },
      },
      agora,
    );

    return { ok: true, id, rotulo: rotuloSensivel(campo) };
  });
}

export type MotivoRecusaCancelamento = 'sem_permissao' | 'inexistente' | 'nao_pendente';

export const MENSAGEM_RECUSA_CANCELAMENTO: Record<MotivoRecusaCancelamento, string> = {
  sem_permissao: 'Seu perfil não cancela pedido de alteração.',
  inexistente: 'Não encontramos esse pedido.',
  nao_pendente: 'Esse pedido já foi decidido pela nossa equipe.',
};

export type ResultadoCancelamento =
  | { ok: true; rotulo: string }
  | { ok: false; motivo: MotivoRecusaCancelamento };

/**
 * A empresa desiste do próprio pedido, enquanto ninguém o decidiu.
 *
 * Existe para o pedido com valor errado não travar o campo para sempre: há um
 * pendente por campo, e sem cancelamento um dígito trocado só se resolveria
 * pedindo à equipe que recuse.
 */
export function cancelarSolicitacao(
  db: Banco,
  ctx: Contexto,
  id: string,
  { ator, origem, agora = new Date() }: EscritaSolicitacao,
): ResultadoCancelamento {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeSolicitarAlteracao(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const orgId = escopoDeDados(ctx);
  const repo = repositorio(db, ctx);
  const quando = agora.toISOString();

  return db.transacao<ResultadoCancelamento>(() => {
    const linha = repo.um(TABELA, id, { colunas: ['campo', 'status'] });
    if (!linha) return { ok: false, motivo: 'inexistente' };
    if (String(linha.status) !== 'PENDENTE') return { ok: false, motivo: 'nao_pendente' };

    const campo = String(linha.campo);
    repo.atualizar(TABELA, id, {
      status: 'CANCELADA',
      decidido_por: ctx.userId,
      decidido_por_nome: ator.nome ?? 'Usuário da empresa',
      decidido_em: quando,
      motivo_decisao: 'Cancelado pela própria empresa.',
      atualizado_em: quando,
    });

    registrarEvento(
      db,
      {
        ator,
        origem,
        organizationId: orgId,
        acao: ACAO_SOLICITACAO.cancelada,
        entidade: TABELA,
        entidadeId: id,
        campo,
      },
      agora,
    );

    return { ok: true, rotulo: rotuloSensivel(campo) };
  });
}

// ---------------------------------------------------------------------------
// Escrita: a decisão da Flex
// ---------------------------------------------------------------------------

export type MotivoRecusaDecisao =
  | 'inexistente'
  | 'nao_pendente'
  | 'motivo_invalido'
  | 'valor_invalido'
  | 'cnpj_em_uso'
  | 'sem_ficha';

export const MENSAGEM_RECUSA_DECISAO: Record<MotivoRecusaDecisao, string> = {
  inexistente: 'Pedido não encontrado.',
  nao_pendente: 'Este pedido já foi decidido. Recarregue a ficha.',
  motivo_invalido: 'Confira o motivo.',
  valor_invalido: 'O valor pedido não passa na validação. Recuse o pedido explicando o motivo.',
  cnpj_em_uso:
    'Esse CNPJ já pertence a outra empresa na plataforma. O pedido não pode ser aprovado.',
  sem_ficha: 'Ficha da empresa não encontrada.',
};

export type ResultadoDecisao =
  | { ok: true; aprovada: boolean; rotulo: string; alterou: boolean }
  | { ok: false; motivo: MotivoRecusaDecisao; campo?: string };

/**
 * Aprova ou recusa o pedido. Aprovar é o único caminho que altera a ficha.
 *
 * Tudo em uma transação: a ficha, o pedido, a trilha da alteração (campo,
 * valor anterior e valor novo) e o evento da decisão. O valor anterior da
 * trilha é lido **dentro** da transação, então é o valor real no instante da
 * escrita — não o que o pedido registrou dias antes.
 *
 * A recusa exige motivo porque o cliente o lê na Central. A aprovação aceita
 * motivo vazio: "aprovado" já diz o que aconteceu.
 */
export function decidirSolicitacao(
  db: Banco,
  ctx: Contexto,
  entrada: { id: string; aprovar: boolean; motivo: unknown; organizacao?: string | null },
  { ator, origem, agora = new Date() }: EscritaSolicitacao,
): ResultadoDecisao {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'cliente.editar');

  const motivo = validarMotivoDecisao(entrada.motivo, !entrada.aprovar);
  if (!motivo.ok) return { ok: false, motivo: 'motivo_invalido', campo: motivo.erro };

  const repo = repositorio(db, ctx);
  const orgId = escopoDeDados(ctx, entrada.organizacao);
  const quando = agora.toISOString();

  return db.transacao<ResultadoDecisao>(() => {
    const pedido = repo.um(TABELA, entrada.id, {
      colunas: ['campo', 'status', 'valor_solicitado'],
      organizacao: entrada.organizacao,
    });
    if (!pedido) return { ok: false, motivo: 'inexistente' };
    if (String(pedido.status) !== 'PENDENTE') return { ok: false, motivo: 'nao_pendente' };

    const campo = String(pedido.campo);
    if (!eCampoSensivel(campo)) return { ok: false, motivo: 'inexistente' };
    const rotulo = rotuloSensivel(campo);

    let alterou = false;

    if (entrada.aprovar) {
      // Revalidado na aprovação, e não só no pedido: a regra do campo pode ter
      // mudado desde então, e gravar na ficha valor que o cadastro recusaria
      // deixaria a empresa com dado que nenhuma outra tela aceita.
      const valor = validarValorSensivel(campo, texto(pedido.valor_solicitado));
      if (!valor.ok) return { ok: false, motivo: 'valor_invalido', campo: valor.erro };

      const ficha = repo.um(FICHA, orgId, {
        colunas: [campo],
        organizacao: entrada.organizacao,
      });
      if (!ficha) return { ok: false, motivo: 'sem_ficha' };

      if (campo === 'cnpj' && cnpjDeOutraEmpresa(db, valor.valor, orgId)) {
        return { ok: false, motivo: 'cnpj_em_uso' };
      }

      const anterior = texto(ficha[campo]);
      repo.atualizar(
        FICHA,
        orgId,
        { [campo]: valor.valor as Parametro, atualizado_em: quando },
        entrada.organizacao,
      );

      const ids = registrarAlteracao(
        db,
        {
          ator,
          origem,
          organizationId: orgId,
          acao: ACAO_SOLICITACAO.aplicada,
          entidade: FICHA,
          entidadeId: orgId,
          antes: { [campo]: anterior },
          depois: { [campo]: valor.valor },
          campos: [campo],
          detalhe: { solicitacao: entrada.id },
        },
        agora,
      );
      alterou = ids.length > 0;
    }

    repo.atualizar(
      TABELA,
      entrada.id,
      {
        status: entrada.aprovar ? 'APROVADA' : 'RECUSADA',
        decidido_por: ctx.userId,
        decidido_por_nome: ator.nome ?? 'Equipe Flex',
        decidido_em: quando,
        motivo_decisao: motivo.valor === '' ? null : motivo.valor,
        atualizado_em: quando,
      },
      entrada.organizacao,
    );

    registrarEvento(
      db,
      {
        ator,
        origem,
        organizationId: orgId,
        acao: entrada.aprovar ? ACAO_SOLICITACAO.aprovada : ACAO_SOLICITACAO.recusada,
        entidade: TABELA,
        entidadeId: entrada.id,
        campo,
        detalhe: motivo.valor === '' ? null : { motivo: motivo.valor },
      },
      agora,
    );

    return { ok: true, aprovada: entrada.aprovar, rotulo, alterou };
  });
}

/**
 * O CNPJ já é de outra empresa?
 *
 * Consulta pelo driver, sem o repositório, e com motivo: a pergunta é
 * **entre** organizações, e o repositório existe para recusar exatamente isso.
 * O que ela devolve é um booleano — nenhum dado de outra empresa atravessa — e
 * ela só é alcançada depois de `cliente.editar`. Sem esta conferência, a
 * aprovação morreria no índice único de `organizations.cnpj` como erro de
 * banco, e a tela diria "erro inesperado" em vez de dizer o que houve.
 */
function cnpjDeOutraEmpresa(db: Banco, cnpj: string, orgId: string): boolean {
  const linha = db.one<{ existe: number }>(
    `SELECT 1 AS existe FROM organizations
      WHERE cnpj = ? AND id <> ? AND excluido_em IS NULL
      LIMIT 1`,
    [cnpj, orgId],
  );
  return linha !== null && linha !== undefined;
}
