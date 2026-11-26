/**
 * Leitura restrita do CPF do representante (tarefa 3.9).
 *
 * ---------------------------------------------------------------------------
 * A promessa que a migração `006` fez e ninguém cumpria
 * ---------------------------------------------------------------------------
 * `006_cadastro.sql` afirma que o CPF do representante é dado pessoal de
 * acesso restrito: só papel com `documento.sensivel.ler` vê o número inteiro.
 * Até aqui a afirmação era só comentário — a ficha do interessado devolvia
 * sempre `cpfMascarado` (o que era o certo a fazer sem a restrição pronta) e
 * nenhum caminho entregava o número a ninguém. Este módulo é o único caminho
 * que entrega, e ele cobra as três coisas que a seção 8 pede: permissão,
 * escopo e trilha.
 *
 * Com os papéis semeados em `001_base.sql` a restrição **tem efeito real**, e
 * isso vale registrar porque na tela de documentos não tinha (pendência
 * humana de D-139): `cliente.ler` é de todos os cinco papéis da Flex, e
 * `documento.sensivel.ler` é só de ADMIN_MASTER, COMERCIAL e FINANCEIRO.
 * Suporte e Técnico abrem a ficha do cliente, leem tudo o que precisam para
 * trabalhar — e veem `***.053.344-**`, sem botão para revelar.
 *
 * ---------------------------------------------------------------------------
 * O número não entra na trilha
 * ---------------------------------------------------------------------------
 * O evento gravado diz **quem** revelou, **quando**, de qual origem e de qual
 * cadastro. `valorAnterior` e `valorNovo` ficam nulos e o detalhe leva o CPF
 * mascarado, nunca o número. Gravar o CPF na trilha para auditar quem o leu
 * seria espalhar o dado que se quer proteger — e `audit_log` é lido por quem
 * tem `auditoria.ler`, que não é a mesma permissão que esta função cobra.
 *
 * `dados-empresa.ts` já segue a mesma regra do outro lado da escrita: quando o
 * cadastro grava o CPF, a trilha registra `'informado'` em vez do número.
 *
 * ---------------------------------------------------------------------------
 * A trilha é gravada antes de o número ser devolvido
 * ---------------------------------------------------------------------------
 * `registrarEvento` vem antes do `return`, e isso é a ordem que importa: se o
 * insert da trilha falhar, a função levanta e ninguém recebe o número. O
 * inverso — devolver e depois tentar registrar — deixaria leitura sem registro
 * exatamente no caso em que o registro é obrigatório.
 *
 * ---------------------------------------------------------------------------
 * Erro ou resultado
 * ---------------------------------------------------------------------------
 * Permissão, escopo e acesso cruzado **levantam**: são defeito de programação
 * ou tentativa. "Não existe CPF neste cadastro" e "esta empresa não veio de
 * cadastro nenhum" devolvem motivo, porque é estado comum do dado e a tela
 * precisa dizer o que aconteceu. Mesma divisão de `gestao-cliente.ts`.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { cpfMascarado, formatarCpf } from '../dominio/documentos-br.ts';

/** Verbo da trilha, no padrão `entidade.acao`. */
export const ACAO_CPF_REPRESENTANTE = 'cliente.cpf_representante.revelado' as const;

/** A permissão que abre o número inteiro (seção 8 e `006_cadastro.sql`). */
export const PERMISSAO_CPF = 'documento.sensivel.ler';

/**
 * De onde a revelação partiu. Vai para o detalhe da trilha porque a pergunta
 * que se faz depois é "em qual tela esta pessoa estava", e o `acao` sozinho
 * não responde.
 */
export const ORIGENS_DA_REVELACAO = ['FICHA_CLIENTE', 'FICHA_INTERESSADO'] as const;
export type OrigemDaRevelacao = (typeof ORIGENS_DA_REVELACAO)[number];

export type AlvoDoCpf =
  | { leadId: string; organizacao: string }
  /** A empresa; o cadastro de origem é resolvido por `lead_origem_id`. */
  | { organizacao: string };

export type MotivoSemCpf =
  | 'cliente_inexistente'
  | 'sem_cadastro_de_origem'
  | 'cadastro_inexistente'
  | 'sem_cpf';

export type ResultadoCpf =
  | { ok: true; leadId: string; cpf: string; formatado: string; mascarado: string }
  | { ok: false; motivo: MotivoSemCpf };

/**
 * Quem pode pedir a revelação. A tela usa isto para **não** desenhar o botão
 * de revelar a quem a função recusaria — e a recusa continua existindo, porque
 * tela é conveniência e a função é a barreira.
 */
export function cpfRevelavelPor(ctx: Contexto): boolean {
  return ctx.escopo === 'FLEX' && pode(ctx, PERMISSAO_CPF);
}

type LeadComCpf = {
  id: string;
  organization_id: string;
  representante_cpf: string | null;
  representante_nome: string | null;
};

/**
 * Revela o CPF do representante e registra a leitura.
 *
 * A organização chega sempre explícita e é conferida por `escopoDeDados`; o id
 * do cadastro, quando vem, é lido **dentro** daquela organização. Trocar o id
 * no formulário para o cadastro de outra empresa não encontra linha: o
 * repositório impõe `organization_id = ?` em toda consulta.
 */
export function revelarCpfDoRepresentante(
  db: Banco,
  ctx: Contexto,
  alvo: AlvoDoCpf,
  contexto: { ator: Ator; origem: Origem; de: OrigemDaRevelacao; agora?: Date },
): ResultadoCpf {
  // Escopo antes da permissão só por clareza da mensagem de erro: `pode` já
  // recusaria sessão de Central, porque a permissão é de área PAINEL.
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_CPF);

  const organizacao = escopoDeDados(ctx, alvo.organizacao);
  const repo = repositorio(db, ctx);

  let leadId: string | null = null;
  if ('leadId' in alvo) {
    leadId = typeof alvo.leadId === 'string' && alvo.leadId !== '' ? alvo.leadId : null;
    if (!leadId) return { ok: false, motivo: 'cadastro_inexistente' };
  } else {
    const empresa = repo.um<{ id: string; lead_origem_id: string | null }>(
      'organizations',
      organizacao,
      { organizacao, colunas: ['id', 'lead_origem_id'] },
    );
    if (!empresa) return { ok: false, motivo: 'cliente_inexistente' };
    // Empresa lançada à mão no Painel, sem cadastro público por trás, não tem
    // CPF em lugar nenhum — e dizer isso é melhor que devolver "sem CPF", que
    // sugeriria um cadastro incompleto que não existe.
    if (!empresa.lead_origem_id) return { ok: false, motivo: 'sem_cadastro_de_origem' };
    leadId = empresa.lead_origem_id;
  }

  const lead = repo.um<LeadComCpf>('leads', leadId, {
    organizacao,
    colunas: ['id', 'organization_id', 'representante_cpf', 'representante_nome'],
  });
  if (!lead) return { ok: false, motivo: 'cadastro_inexistente' };

  const digitos = lead.representante_cpf;
  // Nada a revelar: nada a registrar. Trilha de leitura que não aconteceu é
  // ruído que atrapalha justamente quem for auditar as que aconteceram.
  if (!digitos) return { ok: false, motivo: 'sem_cpf' };

  const mascarado = cpfMascarado(digitos);

  registrarEvento(
    db,
    {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: organizacao,
      acao: ACAO_CPF_REPRESENTANTE,
      entidade: 'leads',
      entidadeId: lead.id,
      campo: 'representante_cpf',
      // Os dois valores ficam nulos de propósito: o número não entra na
      // trilha. O que a trilha guarda é o fato da leitura.
      valorAnterior: null,
      valorNovo: null,
      detalhe: {
        de: contexto.de,
        mascarado,
        representante: lead.representante_nome,
      },
    },
    contexto.agora ?? new Date(),
  );

  return {
    ok: true,
    leadId: lead.id,
    cpf: digitos,
    formatado: formatarCpf(digitos),
    mascarado,
  };
}

const MENSAGEM: Record<MotivoSemCpf, string> = {
  cliente_inexistente:
    'Esta empresa não está mais no seu alcance: ela pode ter sido excluída enquanto a tela estava aberta.',
  sem_cadastro_de_origem:
    'Esta empresa não veio de um cadastro público, então não há CPF de representante registrado.',
  cadastro_inexistente:
    'O cadastro de origem não foi encontrado. Volte para a ficha e abra de novo.',
  sem_cpf: 'O cadastro de origem não informou o CPF do representante.',
};

export function mensagemSemCpf(motivo: MotivoSemCpf): string {
  return MENSAGEM[motivo];
}
