/**
 * Resumo da conta na Central do Cliente (seção 5.1).
 *
 * A seção 5.1 pede sete coisas: situação da conta, assinatura e próxima
 * cobrança, avisos de pagamento pendente e contrato aguardando aceite, status
 * da implantação e da infraestrutura, atalhos do sistema do leiloeiro quando
 * liberados, chamados em andamento e comunicados, e notificações de ação
 * necessária. Hoje três delas têm dado no banco (situação da conta, situação do
 * cadastro e contrato aguardando aceite) e as outras nascem nas fases 5 e 6.
 *
 * Por isso este módulo devolve **duas listas**, e não um objeto com campos
 * fingindo zero: `acoes` é o que a empresa precisa resolver agora, e
 * `indisponiveis` é o bloco que a especificação pede e que ainda não tem de
 * onde sair, com a frase que diz o que falta. Zero fatura e "faturas ainda não
 * existem neste sistema" são afirmações diferentes, e a segunda é a verdadeira
 * (seção 14: nada de dado de exemplo e nada de promessa na interface).
 *
 * ---------------------------------------------------------------------------
 * Guardas
 * ---------------------------------------------------------------------------
 * `exigirEscopo(ctx, 'CLIENTE')` para a função inteira, pelo mesmo motivo de
 * `identidadeDaCentral`: a Flex lê a ficha do cliente no Painel, com
 * `cliente.ler` e com trilha. Depois disso, **cada bloco confere a própria
 * permissão** (D-250): quem não tem `financeiro.ler` não vê linha de cobrança
 * nem a frase sobre ela, e quem não tem `contrato.ler` não fica sabendo que há
 * contrato aguardando aceite. O recorte por empresa é sempre do repositório,
 * que recusa consulta a tabela multiempresa sem filtro de organização.
 *
 * A situação da conta não tem permissão própria: é o estado da empresa de quem
 * está logado, equivalente ao nome dela no cabeçalho, e quem entrou na Central
 * entrou nesta conta.
 */
import { exigirEscopo, pode } from '../auth/rbac.ts';
import { pendenciasVivas } from '../cadastro/complementacao.ts';
import { cadastroMaisRecente } from '../cadastro/dados-empresa.ts';
import { PROXIMO_PASSO, TITULO_ACOMPANHAMENTO } from '../cadastro/visao-revisao.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import {
  descricaoPublicaCliente,
  eStatusCliente,
  rotuloPublicoCliente,
  type StatusCliente,
} from '../dominio/cliente-status.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { ROTA_CONTRATOS_CENTRAL } from './contratos.ts';

/** Situação da conta: o primeiro item da seção 5.1. */
export type ContaNaCentral = {
  status: StatusCliente;
  /** Rótulo escrito para a empresa, não o interno da equipe. */
  rotulo: string;
  descricao: string;
  /** Desde quando vale este estado, já em texto de Brasília. */
  desde: string;
  /**
   * Por que a conta está assim, nas palavras da Flex. Só existe para suspensão
   * e encerramento, onde a migração 011 obriga motivo escrito — a empresa tem
   * direito de ler o motivo, e `audit_log` é leitura de Painel.
   */
  motivo: string | null;
};

/** Situação do cadastro, quando a empresa tem um e o perfil pode lê-lo. */
export type CadastroNaCentral = {
  titulo: string;
  proximoPasso: string;
  protocolo: string | null;
  /** Quantos pedidos de complementação seguem vivos. */
  pedidosAbertos: number;
};

/** O que a empresa precisa resolver. É o "avisos" e o "ação necessária" da 5.1. */
export type AcaoNaCentral = {
  chave: 'cadastro-pedido' | 'contrato-aceite';
  titulo: string;
  descricao: string;
  /** Para onde a tela leva, quando já existe para onde levar. */
  href: string | null;
  /** O que o link diz que faz. Vazio quando não há link. */
  rotuloHref: string | null;
};

/**
 * Bloco que a seção 5.1 pede e que ainda não tem dado de origem. `motivo` diz
 * o que falta, em uma frase, sem prometer data.
 */
export type BlocoIndisponivel = {
  chave: 'assinatura' | 'implantacao' | 'acesso-produto' | 'suporte';
  titulo: string;
  motivo: string;
};

export type ResumoDaCentral = {
  conta: ContaNaCentral;
  cadastro: CadastroNaCentral | null;
  acoes: AcaoNaCentral[];
  indisponiveis: BlocoIndisponivel[];
};

type LinhaOrganizacao = { status: string; status_em: string | null; criado_em: string };
type LinhaTransicao = { para: string; motivo: string | null; ocorrido_em: string };
type LinhaContrato = { codigo: string; titulo: string };

function situacaoDaConta(db: Banco, ctx: Contexto): ContaNaCentral {
  const repo = repositorio(db, ctx);
  const organizacao = repo.um<LinhaOrganizacao>('organizations', orgIdObrigatorio(ctx), {
    colunas: ['status', 'status_em', 'criado_em'],
  });

  // Organização sem linha não deveria existir com sessão aberta, e inventar um
  // estado aqui seria afirmar algo falso sobre a conta.
  if (!organizacao) {
    throw new Error('Sessão de cliente sem organização correspondente.');
  }
  if (!eStatusCliente(organizacao.status)) {
    throw new Error(`Status de cliente desconhecido no banco: ${String(organizacao.status)}`);
  }
  const status = organizacao.status;

  const ultima = repo.lista<LinhaTransicao>('organization_status_transicoes', {
    colunas: ['para', 'motivo', 'ocorrido_em'],
    ordem: { coluna: 'ocorrido_em', direcao: 'desc' },
    limite: 1,
  })[0];

  // O motivo só vale se a última transição é a que explica o estado de agora.
  // Transição antiga ("voltou de suspenso para ativo") não carrega o motivo da
  // suspensão de hoje, e mostrar o texto errado é pior que não mostrar nenhum.
  const atual = ultima && ultima.para === status ? ultima : null;
  const motivo = atual?.motivo?.trim();

  return {
    status,
    rotulo: rotuloPublicoCliente(status),
    descricao: descricaoPublicaCliente(status),
    // `status_em` é a coluna canônica de "desde quando este estado vale" — a
    // migração 011 a preencheu com `criado_em` para quem nunca mudou, e o
    // gatilho a mantém igual ao histórico. Ler do histórico daria data errada
    // justamente no caso em que as duas divergem.
    desde: dataHoraBR(organizacao.status_em ?? organizacao.criado_em),
    motivo: motivo ? motivo : null,
  };
}

function situacaoDoCadastro(db: Banco, ctx: Contexto): CadastroNaCentral | null {
  // Guarda do bloco, e não da página: `cadastroMaisRecente` exige
  // `cadastro.ler` por conta própria e levantaria exceção na tela de quem não
  // tem a chave. Aqui o bloco simplesmente não existe para esse perfil.
  if (!pode(ctx, 'cadastro.ler')) return null;

  const lead = cadastroMaisRecente(db, ctx);
  if (!lead) return null;

  return {
    titulo: TITULO_ACOMPANHAMENTO[lead.status],
    proximoPasso: PROXIMO_PASSO[lead.status],
    protocolo: lead.protocolo,
    pedidosAbertos: pendenciasVivas(db, ctx, lead.id).length,
  };
}

function acoesPendentes(
  db: Banco,
  ctx: Contexto,
  cadastro: CadastroNaCentral | null,
): AcaoNaCentral[] {
  const lista: AcaoNaCentral[] = [];

  if (cadastro && cadastro.pedidosAbertos > 0) {
    const n = cadastro.pedidosAbertos;
    lista.push({
      chave: 'cadastro-pedido',
      titulo: n === 1 ? 'A Flex pediu uma informação' : `A Flex pediu ${n} informações`,
      descricao:
        'A análise do cadastro continua assim que o pedido for atendido. O que falta está na ' +
        'tela do cadastro.',
      href: '/central/cadastro',
      rotuloHref: 'Abrir o cadastro',
    });
  }

  if (pode(ctx, 'contrato.ler')) {
    // O critério é a **versão** que espera aceite, e não só o status do
    // contrato: desde a tarefa 4.11 um contrato `ATIVO` pode ter um aditivo
    // apresentado à espera do aceite novo, e esse é um aceite pendente como
    // qualquer outro. Sem isto, o aviso do painel sumiria justamente no caso em
    // que a empresa precisa decidir algo.
    const aguardando = repositorio(db, ctx).lista<LinhaContrato>('contratos', {
      colunas: ['codigo', 'titulo'],
      onde: `status IN ('AGUARDANDO_ACEITE', 'ATIVO')
             AND EXISTS (SELECT 1 FROM contrato_versoes v
                          WHERE v.contrato_id = contratos.id
                            AND v.organization_id = contratos.organization_id
                            AND v.atual = 1
                            AND v.enviada_em IS NOT NULL
                            AND v.exige_aceite = 1
                            AND NOT EXISTS (SELECT 1 FROM aceites a
                                             WHERE a.versao_id = v.id
                                               AND a.organization_id = v.organization_id))`,
      ordem: { coluna: 'criado_em', direcao: 'asc' },
    });

    const primeiro = aguardando[0];
    if (primeiro) {
      // Sem "está sendo construído": o que a fase ainda não fez não é notícia
      // para a empresa, e anunciá-lo é promessa na interface (seção 14).
      const explicacao = 'O aceite é do representante legal da empresa.';
      lista.push({
        chave: 'contrato-aceite',
        titulo:
          aguardando.length === 1
            ? `Contrato ${primeiro.codigo} aguardando aceite`
            : `${aguardando.length} contratos aguardando aceite`,
        descricao:
          aguardando.length === 1 ? `${primeiro.titulo}. ${explicacao}` : explicacao,
        // A tela de contratos da Central existe desde a tarefa 4.10, e é lá que
        // o aceite acontece: o aviso leva até ela.
        href: ROTA_CONTRATOS_CENTRAL,
        rotuloHref: 'Abrir os contratos',
      });
    }
  }

  return lista;
}

/**
 * Blocos da seção 5.1 sem dado de origem, filtrados pela permissão de quem lê.
 *
 * Cada frase diz o que falta e por quê. Nenhuma promete prazo, e nenhuma
 * sugere que o acesso ao sistema de leilões dependa só de esperar: ele depende
 * de contrato formalizado e de provisionamento concluído (seção 2 e seção 5.7).
 */
function blocosIndisponiveis(ctx: Contexto): BlocoIndisponivel[] {
  const lista: BlocoIndisponivel[] = [];

  if (pode(ctx, 'financeiro.ler')) {
    lista.push({
      chave: 'assinatura',
      titulo: 'Assinatura e próxima cobrança',
      // Nada aqui afirma que a empresa tem contrato: esta tela é lida por quem
      // acabou de se cadastrar, e "os valores do seu contrato" seria contratação
      // dita onde há só cadastro (seção 2).
      motivo:
        'Este sistema ainda não emite cobrança nem mostra fatura, assinatura ou meio de ' +
        'pagamento. Condições comerciais são tratadas com a nossa equipe.',
    });
  }

  if (pode(ctx, 'infra.ler')) {
    lista.push({
      chave: 'implantacao',
      titulo: 'Implantação e infraestrutura',
      motivo:
        'O acompanhamento técnico da implantação ainda não é publicado aqui. A situação geral da ' +
        'sua conta é a do início desta página.',
    });
  }

  if (pode(ctx, 'acesso_produto.usar')) {
    lista.push({
      chave: 'acesso-produto',
      titulo: 'Acesso ao sistema de leilões',
      motivo:
        'Nenhum acesso foi liberado para a sua empresa. Os atalhos aparecem aqui somente depois ' +
        'de contrato formalizado e provisionamento concluído.',
    });
  }

  if (pode(ctx, 'suporte.ler')) {
    lista.push({
      chave: 'suporte',
      titulo: 'Chamados e comunicados',
      motivo:
        'A abertura de chamados pela Central ainda não existe. Para falar com a Flex Auction, ' +
        'use o contato do site.',
    });
  }

  return lista;
}

/** Resumo da conta para a tela inicial da Central. */
export function resumoDaCentral(db: Banco, ctx: Contexto): ResumoDaCentral {
  exigirEscopo(ctx, 'CLIENTE');

  const cadastro = situacaoDoCadastro(db, ctx);

  return {
    conta: situacaoDaConta(db, ctx),
    cadastro,
    acoes: acoesPendentes(db, ctx, cadastro),
    indisponiveis: blocosIndisponiveis(ctx),
  };
}
