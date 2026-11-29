/**
 * Borda de servidor da cobrança do contrato, no Painel (seção 5.5; tarefa 5.3).
 *
 * É a costura entre o cartão "Cobrança" da tela do contrato e os dois atos de
 * `assinaturas.ts`: confere a sessão e o porteiro de mutação, traduz o
 * `FormData` e devolve o estado que a tela desenha. Nenhuma regra mora aqui —
 * derivação, permissão, isolamento e trilha são do serviço, que o teste alcança
 * sem simular o framework.
 *
 * A empresa dona **não** vem do formulário: ela é lida do contrato pelo
 * servidor (`contratoEOrganizacao`), como nas três mutações da formalização.
 * Trocar o id no navegador alcança apenas contrato que o escopo de dados da
 * sessão já alcançava.
 */
import { pode } from '../auth/rbac.ts';
import { contratoEOrganizacao } from '../contratos/visao-contrato.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import { criarAssinaturaDoContrato, mudarStatusDaAssinatura } from './assinaturas.ts';
import { CAMPO_COBRANCA, type EstadoCobranca } from './cobranca-tipos.ts';
import {
  MENSAGEM_CONTRATO_FORA_DE_ALCANCE_NA_COBRANCA,
  mensagemRecusaCobranca,
} from './mensagens-cobranca.ts';

export { CAMPO_COBRANCA, ESTADO_COBRANCA_INICIAL } from './cobranca-tipos.ts';
export type { EstadoCobranca } from './cobranca-tipos.ts';

const MENSAGEM_SEM_LEITURA =
  'O seu perfil não inclui acesso ao financeiro. Peça a um administrador master a permissão de ver o financeiro.';

const MENSAGEM_SEM_EDICAO =
  'O seu perfil vê o financeiro, mas não o altera. Peça a um administrador master a permissão de editar o financeiro.';

const MENSAGEM_SEM_PRECO =
  'O seu perfil não vê preços, e a cobrança é feita dos valores da proposta aceita. Peça a um administrador master a permissão de ver preços.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/**
 * Três conferências e três frases: quem vê o financeiro e não o edita, e quem
 * edita o financeiro e não vê preço, precisam pedir permissões diferentes —
 * mensagem única manda a pessoa pedir a errada.
 */
function abrir(dados: FormData, tentativa: number) {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { ok: false as const, estado: { erro: porteiro.erro, tentativa } };

  const { db, ctx, contexto } = porteiro;
  if (!pode(ctx, 'financeiro.ler')) {
    return { ok: false as const, estado: { erro: MENSAGEM_SEM_LEITURA, tentativa } };
  }
  if (!pode(ctx, 'financeiro.editar')) {
    return { ok: false as const, estado: { erro: MENSAGEM_SEM_EDICAO, tentativa } };
  }
  if (!pode(ctx, 'preco.ler')) {
    return { ok: false as const, estado: { erro: MENSAGEM_SEM_PRECO, tentativa } };
  }

  // O alvo e a empresa dona vêm do contrato, lido pelo servidor.
  const contratoId = texto(dados, CAMPO_COBRANCA.contrato);
  const alvo = contratoId === '' ? null : contratoEOrganizacao(db, ctx, contratoId);
  if (!alvo) {
    return {
      ok: false as const,
      estado: { erro: MENSAGEM_CONTRATO_FORA_DE_ALCANCE_NA_COBRANCA, tentativa },
    };
  }

  return { ok: true as const, db, ctx, contexto, alvo };
}

/** Gera a assinatura do contrato, derivando as condições dele. */
export async function processarCriacaoDaCobranca(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCobranca> {
  const aberta = abrir(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = criarAssinaturaDoContrato(
    aberta.db,
    aberta.ctx,
    { contratoId: aberta.alvo.id, organizacao: aberta.alvo.organizationId },
    aberta.contexto,
  );
  if (!resultado.ok) return { erro: mensagemRecusaCobranca(resultado.motivo), tentativa };

  return {
    salvo: true,
    observacao:
      'A cobrança nasceu pendente: nenhuma fatura foi emitida. Confira as condições e ative a cobrança quando ela puder começar.',
    tentativa,
  };
}

/** Move a cobrança de estado, pelo mapa da seção 7. */
export async function processarMudancaDeEstadoDaCobranca(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCobranca> {
  const aberta = abrir(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = mudarStatusDaAssinatura(
    aberta.db,
    aberta.ctx,
    {
      assinaturaId: texto(dados, CAMPO_COBRANCA.assinatura),
      // O par assinatura/contrato é conferido no servidor: os dois vêm do
      // formulário, e só a empresa ser a mesma não prova que a cobrança é deste
      // contrato.
      contratoId: aberta.alvo.id,
      para: texto(dados, CAMPO_COBRANCA.status),
      motivo: texto(dados, CAMPO_COBRANCA.motivo),
      organizacao: aberta.alvo.organizationId,
    },
    aberta.contexto,
  );
  if (!resultado.ok) {
    const mensagem = mensagemRecusaCobranca(resultado.motivo);
    // Motivo em branco é recusa **do campo**, não da ação: a frase tem de
    // aparecer ao lado do campo que a pessoa precisa preencher.
    if (resultado.motivo === 'motivo_obrigatorio') {
      return { campos: { [CAMPO_COBRANCA.motivo]: mensagem }, tentativa };
    }
    return { erro: mensagem, tentativa };
  }

  return { salvo: true, tentativa };
}
