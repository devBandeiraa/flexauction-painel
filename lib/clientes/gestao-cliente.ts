/**
 * Promoção do interessado ganho a cliente e mudança de estado do cliente
 * (seções 6.3 e 7; tarefa 3.8).
 *
 * Duas operações, e só estas duas:
 *
 *  1. **promover** — o cadastro ganho passa a ter ficha de cliente: os dados
 *     validados do lead viram a ficha corrigível de `organizations`, os
 *     contatos são copiados, e a empresa ganha a marca `cliente_desde`;
 *  2. **mudar de estado** — PROSPECT, EM_IMPLANTACAO, ATIVO, SUSPENSO e
 *     ENCERRADO, pelas transições do mapa único de `cliente-status.ts`, cada
 *     uma com linha de histórico e trilha de auditoria.
 *
 * ---------------------------------------------------------------------------
 * As quatro regras que este módulo não negocia
 * ---------------------------------------------------------------------------
 *
 * **promover não libera nada e não muda estado.** A organização de um lead
 * ganho continua em PROSPECT. Cadastro não é contratação (seção 2): quem sai
 * de PROSPECT é a tarefa 3.14, quando existe contrato formalizado, e o acesso
 * ao sistema de leilões só vem com o provisionamento (seção 5.7). Promover
 * organiza a informação; não concede.
 *
 * **sair de PROSPECT exige ficha promovida.** Sem `cliente_desde` não há
 * cliente, e sem cliente não há implantação. É a regra que impede a empresa
 * que só preencheu um formulário de aparecer como ativa por um UPDATE torto.
 *
 * **a organização vem conferida, nunca confiada.** Mesmo critério de
 * `lib/crm/gestao-lead.ts`: toda função exige a organização explícita e a
 * resolve por `escopoDeDados`. Sessão de cliente que mandasse o id de outra
 * empresa levanta `AcessoCruzadoError` antes de qualquer leitura.
 *
 * **nenhuma escrita sem transação, e a trilha dentro dela.** O histórico, o
 * UPDATE do estado e os eventos de auditoria são um único ato: se o gatilho de
 * `011_clientes.sql` recusar o UPDATE, nem a linha de histórico nem a trilha
 * sobrevivem. (Os módulos da fase 2 gravam a trilha fora da transação — é a
 * dívida 3.23. Código novo já nasce do lado certo.)
 *
 * ---------------------------------------------------------------------------
 * Erro ou resultado
 * ---------------------------------------------------------------------------
 * Permissão e acesso cruzado levantam, porque são defeito ou ataque. Entrada
 * inválida devolve `{ ok: false, motivo }`, porque é a pessoa operando — e a
 * tela precisa do motivo para dizer o que corrigir. Mesma divisão do CRM.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import { registrarEvento, registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import { eStatusLead } from '../dominio/lead-status.ts';
import {
  eStatusCliente,
  exigeMotivoDeStatus,
  transicaoClientePermitida,
  type StatusCliente,
} from '../dominio/cliente-status.ts';
import { LIMITE_MOTIVO_STATUS, LIMITE_NOTA_INTERNA } from './estados-cliente.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_CLIENTE = {
  promovido: 'cliente.promovido',
  statusAlterado: 'cliente.status.alterado',
  fichaAtualizada: 'cliente.ficha.atualizada',
} as const;
// `cliente.contato.copiado` foi declarado e nunca usado (achado 10 da
// revisão). Saiu em vez de ser usado: a cópia é parte da promoção, não um ato
// à parte, e o evento `cliente.promovido` já diz quantos contatos vieram. Um
// verbo por contato encheria a trilha de linhas que ninguém procura por nome.

/** `cliente.editar` cobre promover e mudar de estado (seção 6.6). */
const PERMISSAO_EDITAR = 'cliente.editar';

/**
 * `cliente.ler` guarda as leituras — e guarda de verdade, não por formalidade.
 *
 * As duas funções de leitura deste módulo nasceram sem permissão, só com o
 * escopo de organização, e a revisão independente da tarefa 3.8 mostrou o que
 * isso abria: uma sessão `CLIENTE_ADMIN` lendo o próprio histórico recebia
 * `nota_interna`, o campo que existe justamente para a equipe escrever o que a
 * empresa não lê. Escopo responde "de quem é o dado"; permissão responde "quem
 * pode ver este dado". Faltava a segunda pergunta.
 *
 * `cliente.ler` é permissão de área `PAINEL` (001_base.sql), então
 * `exigirPermissao` barra qualquer sessão de Central antes do escopo. A
 * Central terá a própria leitura, sem a nota (fase 4).
 */
const PERMISSAO_LER = 'cliente.ler';

// Os dois limites moram em `estados-cliente.ts`, que não tem import nenhum: o
// campo da tela precisa do mesmo número, e componente de cliente não pode
// alcançar este módulo, que lê o banco. Reexportados para quem já os importava
// daqui.
export { LIMITE_MOTIVO_STATUS, LIMITE_NOTA_INTERNA } from './estados-cliente.ts';

export type ContextoCliente = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type MotivoFalhaCliente =
  | 'lead_inexistente'
  | 'lead_nao_ganho'
  | 'cliente_inexistente'
  | 'ja_promovido'
  | 'status_invalido'
  | 'transicao_invalida'
  | 'motivo_obrigatorio'
  | 'motivo_longo'
  | 'nota_longa'
  | 'cliente_nao_promovido';

export type ResultadoCliente =
  | { ok: true; alterou: boolean }
  | { ok: false; motivo: MotivoFalhaCliente; campo?: string };

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/**
 * As colunas da ficha que as regras leem antes de escrever.
 *
 * `representante_cpf` não está aqui e não estará: ele vive no lead e a leitura
 * dele é restrita por papel (tarefa 3.9). Este módulo escreve a ficha e nunca
 * precisa do número.
 */
export type ClienteBruto = {
  id: string;
  status: string;
  status_em: string | null;
  cliente_desde: string | null;
  lead_origem_id: string | null;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  criado_em: string;
};

const COLUNAS_CLIENTE = [
  'id',
  'status',
  'status_em',
  'cliente_desde',
  'lead_origem_id',
  'razao_social',
  'nome_fantasia',
  'cnpj',
  'criado_em',
] as const;

/**
 * A organização, lida com a organização conferida.
 *
 * Estado fora do catálogo levanta em vez de ser normalizado, mesmo critério de
 * `leadDaEquipe`: estamos prestes a escrever, e escrever sobre uma linha que o
 * domínio não entende é como o dado corrompido se espalha.
 */
export function clienteDaEquipe(
  db: Banco,
  ctx: Contexto,
  organizacao: string,
): (ClienteBruto & { status: StatusCliente }) | null {
  exigirPermissao(ctx, PERMISSAO_LER);
  const cliente = repositorio(db, ctx).um<ClienteBruto>('organizations', organizacao, {
    organizacao,
    colunas: COLUNAS_CLIENTE,
  });
  if (!cliente) return null;
  if (!eStatusCliente(cliente.status)) {
    throw new Error(`Status de cliente desconhecido no banco: ${String(cliente.status)}`);
  }
  return cliente as ClienteBruto & { status: StatusCliente };
}

export type LinhaTransicao = {
  id: string;
  organization_id: string;
  de: StatusCliente;
  para: StatusCliente;
  motivo: string | null;
  nota_interna: string | null;
  ator_user_id: string | null;
  ator_nome: string | null;
  origem_area: string;
  auditoria_id: string | null;
  ocorrido_em: string;
};

/**
 * Histórico de estado do cliente, do mais recente para o mais antigo.
 *
 * `nota_interna` sai no resultado porque este leitor é do Painel. A Central
 * (fase 4) precisa da própria leitura, sem a nota — e é por isso que a coluna
 * tem esse nome.
 */
export function historicoDeStatus(
  db: Banco,
  ctx: Contexto,
  organizacao: string | null,
  limite = 100,
): LinhaTransicao[] {
  exigirPermissao(ctx, PERMISSAO_LER);
  const orgId = escopoDeDados(ctx, organizacao);
  // Desempate por id, como `eventosDaEntidade` e `historicoDeAtribuicoes`:
  // duas transições no mesmo instante voltariam em ordem indefinida, e numa
  // lista que o leitor lê como cronologia isso é dado errado.
  return repositorio(db, ctx).consultaCrua<LinhaTransicao>(
    `SELECT * FROM organization_status_transicoes
      WHERE organization_id = ?
      ORDER BY ocorrido_em DESC, id DESC
      LIMIT ?`,
    [orgId, limite],
    { tabela: 'organization_status_transicoes', organizacao: orgId },
  );
}

// ---------------------------------------------------------------------------
// Promoção
// ---------------------------------------------------------------------------

/** Campos do lead que viram a ficha do cliente. Sem CPF, por decisão 2 de 011. */
const CAMPOS_COPIADOS = [
  'razao_social',
  'nome_fantasia',
  'cnpj',
  'inscricao_estadual',
  'inscricao_municipal',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'uf',
  'site',
  'email_geral',
  'telefone_geral',
  'representante_nome',
  'representante_cargo',
  'representante_poderes',
] as const;

type CampoCopiado = (typeof CAMPOS_COPIADOS)[number];

type LeadParaFicha = Record<CampoCopiado, string | null> & {
  id: string;
  organization_id: string;
  status: string;
};

export type EntradaPromocao = {
  leadId: string;
  organizacao: string | null;
};

/**
 * Promove o interessado ganho a cliente (seção 6.3).
 *
 * O que acontece, tudo numa transação: a ficha de `organizations` recebe os
 * dados validados do lead, os contatos do cadastro são copiados para
 * `organization_contatos`, e `cliente_desde` e `lead_origem_id` passam a
 * apontar o que originou a ficha.
 *
 * O que **não** acontece: o estado não muda (continua PROSPECT), nenhum acesso
 * é liberado, nenhum contrato é criado.
 *
 * Promover duas vezes devolve `ja_promovido` em vez de sobrescrever a ficha: a
 * equipe pode ter corrigido um endereço depois da promoção, e uma segunda
 * promoção silenciosa desfaria a correção sem ninguém pedir.
 */
export function promoverLeadACliente(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaPromocao,
  contexto: ContextoCliente,
): ResultadoCliente {
  exigirPermissao(ctx, PERMISSAO_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const cliente = clienteDaEquipe(db, ctx, organizacao);
  if (!cliente) return { ok: false, motivo: 'cliente_inexistente' };
  if (cliente.cliente_desde) return { ok: false, motivo: 'ja_promovido' };

  return db.transacao(() => {
    const repo = repositorio(db, ctx);

    // O lead e os contatos também são relidos DENTRO (D-212). Lidos antes do
    // BEGIN, um cadastro que saía de GANHO na janela (voltava a negociação,
    // era arquivado ou excluído) ainda virava cliente, e um contato excluído
    // nesse intervalo era ressuscitado na ficha do cliente.
    const lead = repo.um<LeadParaFicha>('leads', entrada.leadId, {
      organizacao,
      colunas: ['id', 'organization_id', 'status', ...CAMPOS_COPIADOS],
    });
    if (!lead) return { ok: false, motivo: 'lead_inexistente' } as const;
    if (!eStatusLead(lead.status)) {
      throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
    }
    // Só cadastro ganho vira cliente. Qualificado, em proposta ou em negociação
    // ainda é interessado — e perdido ou arquivado nunca mais será.
    if (lead.status !== 'GANHO') return { ok: false, motivo: 'lead_nao_ganho' } as const;

    const contatos = db.query<{
      id: string;
      tipo: string;
      nome: string;
      email: string | null;
      telefone: string | null;
      cargo: string | null;
      observacao: string | null;
    }>(
      `SELECT id, tipo, nome, email, telefone, cargo, observacao
         FROM lead_contatos
        WHERE organization_id = ? AND lead_id = ? AND excluido_em IS NULL
        ORDER BY criado_em`,
      [organizacao, lead.id],
    );

    // A ficha de agora, relida DENTRO da transação. Fora dela, a leitura é de
    // antes e duas promoções simultâneas (dois processos, ou um script
    // concorrente) passariam as duas pela conferência de `cliente_desde` —
    // achado 5 da revisão. O UPDATE condicionado abaixo é a segunda trava.
    const atual =
      repo.um<Record<string, string | null>>('organizations', organizacao, {
        organizacao,
        colunas: [...CAMPOS_COPIADOS, 'cliente_desde'],
      }) ?? null;
    if (!atual) return { ok: false, motivo: 'cliente_inexistente' } as const;
    if (atual.cliente_desde) return { ok: false, motivo: 'ja_promovido' } as const;

    // O que o cadastro informou preenche o **vazio** da ficha, e não vence
    // valor que já está nela — é o que este comentário sempre prometeu, e o
    // que o código só passou a fazer na tarefa 4.4. Antes, `lead ?? atual`
    // dava a última palavra ao cadastro, e promover **desfazia** em silêncio
    // uma alteração de dado sensível já aprovada (seção 5.2) ou uma correção
    // feita pela empresa na Central, com as duas telas continuando a afirmar
    // que o valor novo valia. O cadastro em rascunho mantém a ficha em dia
    // (`salvarDadosEmpresa`), então inverter a ordem não perde correção
    // nenhuma: o que diverge aqui divergiu de propósito, depois do envio.
    const antes: Record<string, unknown> = {};
    const ficha: Record<string, string | null> = {};
    for (const campo of CAMPOS_COPIADOS) {
      antes[campo] = atual[campo] ?? null;
      ficha[campo] = atual[campo] ?? lead[campo] ?? null;
    }
    // Razão social é NOT NULL na organização: cadastro sem ela não existe (o
    // CHECK de 006 garante), mas o fallback deixa a invariante explícita.
    ficha.razao_social = atual.razao_social ?? lead.razao_social ?? cliente.razao_social;

    const alteradas = db.run(
      `UPDATE organizations
          SET ${CAMPOS_COPIADOS.map((c) => `${c} = ?`).join(', ')},
              cliente_desde = ?, lead_origem_id = ?, atualizado_em = ?
        WHERE id = ? AND cliente_desde IS NULL`,
      [...CAMPOS_COPIADOS.map((c) => ficha[c] ?? null), iso, lead.id, iso, organizacao],
    ).alteradas;
    // Promoção que não alterou linha é promoção que perdeu a corrida.
    if (alteradas !== 1) return { ok: false, motivo: 'ja_promovido' } as const;

    for (const contato of contatos) {
      // Contato de função já ocupada na ficha não entra: o índice único
      // parcial de 011 recusaria, e a promoção inteira cairia por causa de um
      // contato repetido. A função é um papel, e quem já está nele fica.
      const ocupado =
        contato.tipo !== 'OUTRO' &&
        db.one<{ id: string }>(
          `SELECT id FROM organization_contatos
            WHERE organization_id = ? AND tipo = ? AND excluido_em IS NULL`,
          [organizacao, contato.tipo],
        );
      if (ocupado) continue;

      repo.inserir(
        'organization_contatos',
        {
          id: novoId('oct'),
          tipo: contato.tipo,
          nome: contato.nome,
          email: contato.email,
          telefone: contato.telefone,
          cargo: contato.cargo,
          observacao: contato.observacao,
          origem_lead_contato_id: contato.id,
          criado_em: iso,
          atualizado_em: iso,
        },
        organizacao,
      );
    }

    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CLIENTE.promovido,
        entidade: 'organizations',
        entidadeId: organizacao,
        detalhe: {
          leadId: lead.id,
          contatosCopiados: contatos.length,
          statusMantido: cliente.status,
        },
      },
      agora,
    );

    // Uma linha por campo que a ficha ganhou. A pergunta que a trilha responde
    // depois é "de onde veio este endereço", e a resposta é esta.
    //
    // `cliente_desde` e `lead_origem_id` entram na mesma chamada: eles mudam
    // nesta escrita e a seção 2 pede autor, data, valor anterior e valor novo
    // de toda alteração relevante — e "quando esta empresa virou cliente" é
    // das mais relevantes que existem aqui. Antes ficavam implícitos no evento
    // `cliente.promovido`, que é narrativa, não par de valores (achado 10).
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CLIENTE.fichaAtualizada,
        entidade: 'organizations',
        entidadeId: organizacao,
        antes: { ...antes, cliente_desde: null, lead_origem_id: null },
        depois: { ...ficha, cliente_desde: iso, lead_origem_id: lead.id },
        campos: [...CAMPOS_COPIADOS, 'cliente_desde', 'lead_origem_id'],
      },
      agora,
    );

    return { ok: true, alterou: true } as const;
  });
}

// ---------------------------------------------------------------------------
// Estado do cliente
// ---------------------------------------------------------------------------

export type EntradaStatus = {
  organizacao: string | null;
  para: StatusCliente;
  /** Obrigatório ao suspender e ao encerrar. Vai para a Central. */
  motivo?: string | null;
  /** Nota da equipe. Não sai para a Central. */
  notaInterna?: string | null;
};

/**
 * Muda o estado do cliente pelas transições válidas (seção 7).
 *
 * A ordem dentro da transação é imposta pelo gatilho de `011_clientes.sql`:
 * grava o histórico, depois atualiza a organização com o mesmo `status_em`. Se
 * alguém trocar a ordem, o UPDATE é recusado pelo banco — que é o ponto.
 */
export function mudarStatusCliente(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaStatus,
  contexto: ContextoCliente,
): ResultadoCliente {
  exigirPermissao(ctx, PERMISSAO_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  if (!eStatusCliente(entrada.para)) {
    return { ok: false, motivo: 'status_invalido', campo: 'status' };
  }

  const motivo = limpar(entrada.motivo);
  const nota = limpar(entrada.notaInterna);
  if (motivo && motivo.length > LIMITE_MOTIVO_STATUS) {
    return { ok: false, motivo: 'motivo_longo', campo: 'motivo' };
  }
  if (nota && nota.length > LIMITE_NOTA_INTERNA) {
    return { ok: false, motivo: 'nota_longa', campo: 'notaInterna' };
  }

  // O estado atual é lido DENTRO da transação e o UPDATE é condicionado a ele
  // (D-212, D-264, D-272). Lido antes do BEGIN, duas mudanças concorrentes
  // passavam as duas pela validação de transição: ATIVO→SUSPENSO e
  // ATIVO→ENCERRADO gravavam dois históricos dizendo ambos `de = ATIVO`, duas
  // linhas de trilha com um par de valores que nunca existiu, e o status final
  // era de quem escreveu por último.
  return db.transacao<ResultadoCliente>(() => {
    const repo = repositorio(db, ctx);

    const cliente = clienteDaEquipe(db, ctx, organizacao);
    if (!cliente) return { ok: false, motivo: 'cliente_inexistente' };

    const de = cliente.status;
    // Pedir o estado que já vale não é erro nem mudança: é tela recarregada ou
    // dois cliques. Nada é gravado, e o histórico não ganha ruído.
    if (de === entrada.para) return { ok: true, alterou: false };

    if (!transicaoClientePermitida(de, entrada.para)) {
      return { ok: false, motivo: 'transicao_invalida', campo: 'status' };
    }
    if (exigeMotivoDeStatus(entrada.para) && !motivo) {
      return { ok: false, motivo: 'motivo_obrigatorio', campo: 'motivo' };
    }
    // Empresa que nunca foi promovida não tem ficha de cliente, e sem ficha não
    // há implantação nem encerramento de nada.
    if (de === 'PROSPECT' && !cliente.cliente_desde) {
      return { ok: false, motivo: 'cliente_nao_promovido' };
    }

    const auditoriaId = registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CLIENTE.statusAlterado,
        entidade: 'organizations',
        entidadeId: organizacao,
        campo: 'status',
        valorAnterior: de,
        valorNovo: entrada.para,
        detalhe: motivo ? { motivo } : null,
      },
      agora,
    );

    repo.inserir(
      'organization_status_transicoes',
      {
        id: novoId('ost'),
        de,
        para: entrada.para,
        motivo,
        nota_interna: nota,
        ator_user_id: contexto.ator.userId ?? null,
        ator_nome: contexto.ator.nome ?? null,
        origem_area: contexto.origem.area,
        auditoria_id: auditoriaId,
        ocorrido_em: iso,
        criado_em: iso,
      },
      organizacao,
    );

    // Condicionado ao estado que acabou de ser lido: corrida perdida não
    // escreve nada, e derrubar a transação desfaz o histórico e a trilha que
    // descreviam uma transição que não aconteceu (mesmo critério de D-264).
    // Entre conexões, o conflito de escrita do WAL costuma levantar antes de
    // chegar a zero: este ramo é a rede de segurança, não o caminho comum.
    const alteradas = db.run(
      `UPDATE organizations
          SET status = ?, status_em = ?, atualizado_em = ?
        WHERE id = ? AND status = ?`,
      [entrada.para, iso, iso, organizacao, de],
    ).alteradas;
    if (alteradas !== 1) {
      throw new Error(
        `O status do cliente ${organizacao} mudou entre a leitura e a escrita: ` +
          'a transição foi desfeita.',
      );
    }

    return { ok: true, alterou: true };
  });
}
