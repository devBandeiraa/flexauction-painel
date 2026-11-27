/**
 * Rascunho do cadastro: o que foi digitado e ainda não virou valor validado
 * (seções 4.1, "salvar cadastro como rascunho e continuar depois", e 4.6,
 * "permitir salvar rascunho e editar enquanto não enviado").
 *
 * Há **dois sentidos de rascunho** no cadastro, e confundi-los dá defeito:
 *
 *  1. o lead em status `RASCUNHO` — o cadastro que ainda não foi enviado para
 *     análise. É ele que `dados-empresa.ts` governa, e o que ele guarda já
 *     passou pela validação do servidor;
 *  2. a linha de `cadastro_rascunhos` — o texto que a pessoa digitou e que
 *     **não** passou pela validação: CEP com dígito a menos, e-mail pela
 *     metade, telefone começado. É o que este módulo governa.
 *
 * O segundo existe porque o primeiro não pode afrouxar: é a validação do lead
 * que protege a análise comercial de dado inventado. Sem esta tabela, quem
 * fecha a aba no meio de um formulário de 24 campos perde tudo o que escreveu,
 * e o formulário só aceita salvar quando está inteiro e correto.
 *
 * Três regras:
 *
 *  - **o tenant vem da sessão.** Nenhum id de lead ou de rascunho vem da
 *    requisição: o cadastro é achado pela organização do contexto;
 *  - **só se mexe em cadastro não enviado.** Depois do envio, o rascunho não
 *    tem para que servir, e alterar dado passa pela regra da seção 5.2;
 *  - **a trilha registra o ato, não o conteúdo.** Auditoria de rascunho guarda
 *    quem salvou, quando, de onde e quantos campos — nunca os valores. Repetir
 *    em `audit_log` cada versão intermediária do que foi digitado espalharia
 *    dado pessoal sem finalidade (seção 8) e afogaria a trilha em ruído.
 *
 * Sobre `etapas_concluidas`: **nenhum caminho a escreve**, de propósito.
 * Conclusão de passo é derivada do dado em `lib/cadastro/passos.ts`
 * (`empresaCompleta` lê o lead), e dois lugares dizendo se um passo acabou
 * divergem no primeiro defeito. A coluna veio da migração 006 e continua lida
 * aqui para o módulo não mentir sobre o que está no banco.
 */
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { repositorio } from '../db/repositorio.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { cadastroAberto } from './dados-empresa.ts';
import { exigirLeituraDeCadastro, podeEditarCadastro } from './guardas.ts';
import { PASSOS, type ChavePasso } from './passos.ts';

export const ACAO_RASCUNHO = {
  salvo: 'cadastro.rascunho.salvo',
  descartado: 'cadastro.rascunho.descartado',
  recusado: 'cadastro.rascunho.recusado',
} as const;

/**
 * Tetos do que o rascunho aceita guardar.
 *
 * Eles não são sobre dado humano: o formulário da empresa tem 24 campos e o
 * maior deles aceita 600 caracteres. São sobre requisição forjada — a Server
 * Action recebe `FormData`, e nada impede alguém de postar mil campos de um
 * megabyte cada para encher a tabela da própria organização. O limite por
 * campo é folgado em relação ao formulário (`LIMITE_EMPRESA.poderes` é 600) de
 * propósito: rascunho corta texto é pior que rascunho recusa o salvamento.
 */
export const LIMITE_RASCUNHO = {
  /** Caracteres por campo guardado. */
  campo: 2_000,
  /** Campos por etapa. */
  campos: 80,
  /** Caracteres do JSON inteiro, somadas todas as etapas. */
  json: 64_000,
} as const;

/** Nome de campo aceito. Chave fora disto é requisição forjada, não formulário. */
const NOME_CAMPO = /^[A-Za-z][A-Za-z0-9_]{0,48}$/;

export type EtapaRascunho = ChavePasso;

export type Rascunho = {
  id: string;
  leadId: string;
  etapaAtual: EtapaRascunho;
  /** Lido, nunca escrito — ver o comentário do módulo. */
  etapasConcluidas: EtapaRascunho[];
  /** Campos digitados por etapa, ainda sem validação. */
  dados: Partial<Record<EtapaRascunho, Record<string, string>>>;
  /**
   * Quem salvou por último. É o vínculo com o representante que preenche, e
   * serve ao aviso "outra pessoa da empresa mexeu neste cadastro" — nunca ao
   * isolamento, que é por organização.
   */
  atualizadoPorUserId: string | null;
  atualizadoEm: string;
};

export type MotivoRecusaRascunho =
  | 'sem_cadastro'
  | 'cadastro_enviado'
  | 'rascunho_grande'
  | 'sem_permissao';

export type ResultadoRascunho =
  | { ok: true; etapa: EtapaRascunho; campos: number; vazio: boolean }
  | { ok: false; motivo: MotivoRecusaRascunho };

export const MENSAGEM_RECUSA_RASCUNHO: Record<MotivoRecusaRascunho, string> = {
  sem_cadastro:
    'Não encontramos um cadastro aberto para a sua empresa. Recarregue a página e, se o aviso ' +
    'continuar, fale com a nossa equipe.',
  cadastro_enviado:
    'Este cadastro já foi enviado para análise e não pode mais ser alterado por aqui. Para ' +
    'corrigir alguma informação, responda o e-mail do protocolo ou fale com a nossa equipe.',
  rascunho_grande:
    'Não conseguimos guardar este formulário: há mais conteúdo do que o rascunho aceita. ' +
    'Reduza o texto dos campos mais longos e salve de novo.',
  sem_permissao:
    'O seu perfil pode ver o cadastro, mas não alterá-lo. Peça ao administrador da sua empresa para ' +
    'concluir esta etapa ou para ajustar o seu perfil.',
};

export type ContextoRascunho = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

function eEtapa(valor: unknown): valor is EtapaRascunho {
  return typeof valor === 'string' && PASSOS.some((passo) => passo.chave === valor);
}

type LinhaRascunho = {
  id: string;
  lead_id: string;
  etapa_atual: string;
  etapas_concluidas: string;
  dados: string;
  atualizado_por_user_id: string | null;
  atualizado_em: string;
};

/**
 * JSON do banco para objeto, sem confiar no conteúdo.
 *
 * `dados` é texto opaco para o SQLite: quem o lê precisa aguentar JSON inválido,
 * tipo errado e chave desconhecida sem derrubar a tela do cadastro. Conteúdo
 * irreconhecível é descartado, não corrigido — ele é rascunho, e perder um
 * rascunho corrompido é melhor que adivinhar o que ele queria dizer.
 */
function lerDados(texto: string): Partial<Record<EtapaRascunho, Record<string, string>>> {
  let cru: unknown;
  try {
    cru = JSON.parse(texto);
  } catch {
    return {};
  }
  if (cru === null || typeof cru !== 'object' || Array.isArray(cru)) return {};

  const saida: Partial<Record<EtapaRascunho, Record<string, string>>> = {};
  for (const [etapa, campos] of Object.entries(cru as Record<string, unknown>)) {
    if (!eEtapa(etapa)) continue;
    if (campos === null || typeof campos !== 'object' || Array.isArray(campos)) continue;
    const limpos: Record<string, string> = {};
    for (const [nome, valor] of Object.entries(campos as Record<string, unknown>)) {
      if (typeof valor === 'string' && NOME_CAMPO.test(nome)) limpos[nome] = valor;
    }
    if (Object.keys(limpos).length > 0) saida[etapa] = limpos;
  }
  return saida;
}

function lerEtapas(texto: string): EtapaRascunho[] {
  try {
    const cru: unknown = JSON.parse(texto);
    return Array.isArray(cru) ? cru.filter(eEtapa) : [];
  } catch {
    return [];
  }
}

function paraRascunho(linha: LinhaRascunho): Rascunho {
  return {
    id: linha.id,
    leadId: linha.lead_id,
    etapaAtual: eEtapa(linha.etapa_atual) ? linha.etapa_atual : 'empresa',
    etapasConcluidas: lerEtapas(linha.etapas_concluidas),
    dados: lerDados(linha.dados),
    atualizadoPorUserId: linha.atualizado_por_user_id,
    atualizadoEm: linha.atualizado_em,
  };
}

/** Rascunho do cadastro aberto da organização da sessão, se houver. */
export function lerRascunho(db: Banco, ctx: Contexto, leadId: string): Rascunho | null {
  // O rascunho é o formulário como foi digitado: tem os mesmos dados do
  // cadastro, inclusive CPF do representante. Mesma guarda da leitura gravada.
  exigirLeituraDeCadastro(ctx);
  const linha = repositorio(db, ctx).lista<LinhaRascunho>('cadastro_rascunhos', {
    onde: 'lead_id = ?',
    parametros: [leadId],
    limite: 1,
  })[0];
  return linha ? paraRascunho(linha) : null;
}

/** Só os campos de uma etapa, prontos para preencher o formulário. */
export function camposDaEtapa(
  rascunho: Rascunho | null,
  etapa: EtapaRascunho,
): Record<string, string> {
  return rascunho?.dados[etapa] ?? {};
}

/**
 * Nome de quem salvou o rascunho por último, quando não foi quem está olhando.
 *
 * Devolve `null` quando foi a própria pessoa — a tela não tem o que avisar — e
 * também quando o usuário não existe mais ou não é da organização da sessão. O
 * `JOIN` com `memberships` não é enfeite: é o que mantém a leitura dentro do
 * tenant mesmo partindo de uma coluna de usuário.
 */
export function autorDoRascunho(
  db: Banco,
  ctx: Contexto,
  rascunho: Rascunho | null,
): string | null {
  exigirLeituraDeCadastro(ctx);
  const userId = rascunho?.atualizadoPorUserId;
  if (!userId || userId === ctx.userId) return null;

  const repo = repositorio(db, ctx);
  const linha = repo.consultaCrua<{ nome: string }>(
    `SELECT u.nome AS nome
       FROM users u
       JOIN memberships m ON m.user_id = u.id
      WHERE u.id = ? AND m.organization_id = ? AND m.revogado_em IS NULL
        AND u.excluido_em IS NULL`,
    [userId, repo.organizacaoDe()],
    { tabela: 'memberships' },
  )[0];
  return linha?.nome ?? null;
}

/**
 * Campos do formulário para o que vai ao banco.
 *
 * Campo vazio sai: "apaguei o que havia escrito" não é rascunho a guardar, e
 * guardar as 24 chaves vazias de um formulário em branco criaria rascunho onde
 * ninguém digitou nada — e aí a tela avisaria "retomamos o que você digitou"
 * sem ter o que retomar.
 */
function normalizar(campos: Record<string, string>): {
  limpos: Record<string, string>;
  excedeu: boolean;
} {
  const limpos: Record<string, string> = {};
  let excedeu = false;
  for (const [nome, valor] of Object.entries(campos)) {
    if (!NOME_CAMPO.test(nome) || typeof valor !== 'string') continue;
    const texto = valor.trim();
    if (texto === '') continue;
    if (texto.length > LIMITE_RASCUNHO.campo) {
      excedeu = true;
      continue;
    }
    if (Object.keys(limpos).length >= LIMITE_RASCUNHO.campos) {
      excedeu = true;
      break;
    }
    limpos[nome] = texto;
  }
  return { limpos, excedeu };
}

/** O lead que o rascunho acompanha, já conferido como editável. */
function cadastroEditavel(
  db: Banco,
  ctx: Contexto,
  contexto: ContextoRascunho,
  agora: Date,
): { ok: true; leadId: string } | { ok: false; motivo: MotivoRecusaRascunho } {
  const lead = cadastroAberto(db, ctx);
  if (!lead) return { ok: false, motivo: 'sem_cadastro' };
  if (lead.status !== 'RASCUNHO') {
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: orgIdObrigatorio(ctx),
        acao: ACAO_RASCUNHO.recusado,
        entidade: 'leads',
        entidadeId: lead.id,
        detalhe: { motivo: 'cadastro já enviado', status: lead.status },
      },
      agora,
    );
    return { ok: false, motivo: 'cadastro_enviado' };
  }
  return { ok: true, leadId: lead.id };
}

type Gravacao = {
  dados: Partial<Record<EtapaRascunho, Record<string, string>>>;
  etapaAtual: EtapaRascunho;
};

/** Escreve a linha do rascunho, criando-a se o lead ainda não tiver uma. */
function gravar(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  existente: Rascunho | null,
  { dados, etapaAtual }: Gravacao,
  iso: string,
): { ok: true } | { ok: false; motivo: MotivoRecusaRascunho } {
  const json = JSON.stringify(dados);
  if (json.length > LIMITE_RASCUNHO.json) return { ok: false, motivo: 'rascunho_grande' };

  const repo = repositorio(db, ctx);
  if (existente) {
    repo.atualizar('cadastro_rascunhos', existente.id, {
      etapa_atual: etapaAtual,
      dados: json,
      atualizado_por_user_id: ctx.userId,
      atualizado_em: iso,
    });
  } else {
    // Lead aberto pelo Painel (origem `PAINEL`) chega aqui sem rascunho: o
    // passo 1 do cadastro público cria a linha, outro caminho não.
    repo.inserir('cadastro_rascunhos', {
      id: novoId('rsc'),
      lead_id: leadId,
      atualizado_por_user_id: ctx.userId,
      etapa_atual: etapaAtual,
      dados: json,
      criado_em: iso,
      atualizado_em: iso,
    });
  }
  return { ok: true };
}

/**
 * Guarda o que foi digitado numa etapa, sem validar.
 *
 * Chamado de dois lugares, e os dois importam: do botão "salvar e continuar
 * depois", que é o pedido explícito da seção 4.1, e de dentro da recusa por
 * dado inválido — porque recusa que apaga o que a pessoa escreveu transforma
 * um erro de digitação em formulário refeito do zero.
 */
export function salvarRascunho(
  db: Banco,
  ctx: Contexto,
  entrada: { etapa: EtapaRascunho; campos: Record<string, string> },
  contexto: ContextoRascunho,
): ResultadoRascunho {
  // Guardar sem validar é escrita no cadastro como qualquer outra (D-278).
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const orgId = orgIdObrigatorio(ctx);

  const { limpos, excedeu } = normalizar(entrada.campos);
  if (excedeu) return { ok: false, motivo: 'rascunho_grande' };
  const vazio = Object.keys(limpos).length === 0;

  // Leitura e gravação na mesma transação (D-212, D-272). O `dados` gravado é o
  // blob inteiro, montado por cima do que estava no banco: lendo antes do
  // `BEGIN`, duas etapas salvas ao mesmo tempo partiam do mesmo blob e a
  // segunda apagava a etapa da primeira — sem autor, sem par de valores, e a
  // pessoa reencontrava o formulário em branco. A recusa por tamanho sai antes
  // de qualquer escrita e, não sendo erro, não dispara rollback.
  const gravacao = db.transacao(() => {
    const editavel = cadastroEditavel(db, ctx, contexto, agora);
    if (!editavel.ok) return editavel;

    const existente = lerRascunho(db, ctx, editavel.leadId);
    const dados = { ...(existente?.dados ?? {}) };
    if (vazio) delete dados[entrada.etapa];
    else dados[entrada.etapa] = limpos;

    const feita = gravar(db, ctx, editavel.leadId, existente, { dados, etapaAtual: entrada.etapa }, iso);
    if (!feita.ok) return feita;

    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: orgId,
        acao: vazio ? ACAO_RASCUNHO.descartado : ACAO_RASCUNHO.salvo,
        entidade: 'cadastro_rascunhos',
        entidadeId: existente?.id ?? null,
        campo: entrada.etapa,
        // Quantidade, não conteúdo: ver a terceira regra do módulo.
        detalhe: { etapa: entrada.etapa, campos: Object.keys(limpos).length },
      },
      agora,
    );
    return feita;
  });
  if (!gravacao.ok) return gravacao;

  return { ok: true, etapa: entrada.etapa, campos: Object.keys(limpos).length, vazio };
}

/**
 * Descarta o rascunho de uma etapa, ou de todas quando `etapa` é omitida.
 *
 * Dois usos: a pessoa escolhe voltar ao que está gravado no cadastro, e o envio
 * para análise apaga o rascunho inteiro (tarefa 2.14) — depois do envio ele não
 * tem finalidade e guardaria dado pessoal por nada (seção 8).
 *
 * Esvazia o conteúdo em vez de apagar a linha: o índice único do schema garante
 * um rascunho por lead, a linha guarda em qual etapa a pessoa está, e remover
 * linha exigiria abrir um caminho de exclusão na camada de isolamento para
 * ganhar nada — sem `dados`, não resta dado pessoal nenhum ali.
 */
type ResultadoDescarte =
  | { ok: true; descartou: boolean }
  | { ok: false; motivo: MotivoRecusaRascunho };

export function descartarRascunho(
  db: Banco,
  ctx: Contexto,
  alvo: { etapa?: EtapaRascunho },
  contexto: ContextoRascunho,
): ResultadoDescarte {
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const orgId = orgIdObrigatorio(ctx);

  // Descarte, leitura e trilha na mesma transação (seção 8, D-212): o que foi
  // apagado só fica registrado no evento, perder o evento é apagar sem deixar
  // rastro, e o blob lido antes do `BEGIN` faria o descarte de uma etapa
  // ressuscitar o conteúdo que outra gravação acabou de apagar.
  return db.transacao<ResultadoDescarte>(() => {
    const lead = cadastroAberto(db, ctx);
    if (!lead) return { ok: false, motivo: 'sem_cadastro' };

    const existente = lerRascunho(db, ctx, lead.id);
    if (!existente) return { ok: true, descartou: false };

    const dados = { ...existente.dados };
    const tinha = alvo.etapa ? dados[alvo.etapa] !== undefined : Object.keys(dados).length > 0;
    if (alvo.etapa) delete dados[alvo.etapa];

    const feita = gravar(
      db,
      ctx,
      lead.id,
      existente,
      { dados: alvo.etapa ? dados : {}, etapaAtual: alvo.etapa ?? existente.etapaAtual },
      iso,
    );
    if (!feita.ok) return feita;

    if (tinha) {
      registrarEvento(
        db,
        {
          ator: contexto.ator,
          origem: contexto.origem,
          organizationId: orgId,
          acao: ACAO_RASCUNHO.descartado,
          entidade: 'cadastro_rascunhos',
          entidadeId: existente.id,
          campo: alvo.etapa ?? null,
          detalhe: { etapa: alvo.etapa ?? 'todas' },
        },
        agora,
      );
    }
    return { ok: true, descartou: tinha };
  });
}
