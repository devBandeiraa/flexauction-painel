/**
 * Borda de servidor das faturas, no Painel (seções 5.5 e 7; tarefa 5.4).
 *
 * É a costura entre o bloco de faturas da tela do contrato e os dois atos de
 * `faturas.ts`: confere a sessão e o porteiro de mutação, traduz o `FormData` e
 * devolve o estado que a tela desenha. Nenhuma regra mora aqui — idempotência,
 * derivação, permissão, isolamento e trilha são do serviço, que o teste alcança
 * sem simular o framework.
 *
 * A empresa dona **não** vem do formulário: ela é lida do contrato pelo
 * servidor (`contratoEOrganizacao`), como nas mutações da formalização e da
 * cobrança. O par assinatura/contrato e o par fatura/assinatura também são
 * conferidos no serviço, porque os dois ids chegam de campo oculto.
 */
import { pode } from '../auth/rbac.ts';
import { contratoEOrganizacao } from '../contratos/visao-contrato.ts';
import { dataBR } from '../dominio/formato.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import { CAMPO_FATURA, type EstadoCobranca } from './cobranca-tipos.ts';
import { emitirFaturaDoCiclo, mudarStatusDaFatura } from './faturas.ts';
import { MENSAGEM_CONTRATO_FORA_DE_ALCANCE_NA_COBRANCA } from './mensagens-cobranca.ts';
import { mensagemRecusaFatura } from './mensagens-fatura.ts';

const MENSAGEM_SEM_EDICAO =
  'O seu perfil vê o financeiro, mas não o altera. Peça a um administrador master a permissão de editar o financeiro.';

const MENSAGEM_SEM_CONTRATO =
  'A fatura cobra a condição do contrato, e o seu perfil não vê contratos. Peça a um administrador master a permissão de ver contratos.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

function abrir(dados: FormData, tentativa: number) {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { ok: false as const, estado: { erro: porteiro.erro, tentativa } };

  const { db, ctx, contexto } = porteiro;
  // Duas frases e não uma: quem vê o financeiro sem poder editar e quem edita o
  // financeiro sem ver contrato precisam pedir permissões diferentes.
  if (!pode(ctx, 'financeiro.editar')) {
    return { ok: false as const, estado: { erro: MENSAGEM_SEM_EDICAO, tentativa } };
  }
  if (!pode(ctx, 'contrato.ler')) {
    return { ok: false as const, estado: { erro: MENSAGEM_SEM_CONTRATO, tentativa } };
  }

  const contratoId = texto(dados, CAMPO_FATURA.contrato);
  const alvo = contratoId === '' ? null : contratoEOrganizacao(db, ctx, contratoId);
  if (!alvo) {
    return {
      ok: false as const,
      estado: { erro: MENSAGEM_CONTRATO_FORA_DE_ALCANCE_NA_COBRANCA, tentativa },
    };
  }

  return { ok: true as const, db, ctx, contexto, alvo };
}

/** Emite a fatura do ciclo em aberto da cobrança deste contrato. */
export async function processarEmissaoDeFatura(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCobranca> {
  const aberta = abrir(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = emitirFaturaDoCiclo(
    aberta.db,
    aberta.ctx,
    {
      assinaturaId: texto(dados, CAMPO_FATURA.assinatura),
      contratoId: aberta.alvo.id,
      organizacao: aberta.alvo.organizationId,
    },
    aberta.contexto,
  );
  if (!resultado.ok) return { erro: mensagemRecusaFatura(resultado.motivo), tentativa };

  return {
    salvo: true,
    observacao: `Fatura ${resultado.numero} emitida, com vencimento em ${dataBR(
      resultado.vencimentoEm,
    )}. Ela já está visível para a empresa na Central do Cliente.`,
    tentativa,
  };
}

/** Move uma fatura de estado, pelo mapa da seção 7. */
export async function processarMudancaDeEstadoDaFatura(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCobranca> {
  const aberta = abrir(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  // A conferência do par fatura/assinatura não é opcional: campo oculto
  // apagado recusaria a conferência em vez de recusar o ato (achado da revisão
  // desta tarefa).
  const assinaturaDoFormulario = texto(dados, CAMPO_FATURA.assinatura);
  if (assinaturaDoFormulario === '') {
    return { erro: mensagemRecusaFatura('fatura_inexistente'), tentativa };
  }

  const resultado = mudarStatusDaFatura(
    aberta.db,
    aberta.ctx,
    {
      faturaId: texto(dados, CAMPO_FATURA.fatura),
      // O par fatura/assinatura é conferido no servidor: os dois ids vêm do
      // formulário, e a empresa ser a mesma não prova que a fatura é desta
      // cobrança.
      assinaturaId: assinaturaDoFormulario,
      para: texto(dados, CAMPO_FATURA.status),
      motivo: texto(dados, CAMPO_FATURA.motivo),
      organizacao: aberta.alvo.organizationId,
    },
    aberta.contexto,
  );
  if (!resultado.ok) {
    const mensagem = mensagemRecusaFatura(resultado.motivo);
    // Motivo em branco é recusa **do campo**, não da ação: a frase tem de
    // aparecer ao lado do campo que a pessoa precisa preencher.
    if (resultado.motivo === 'motivo_obrigatorio') {
      return { campos: { [CAMPO_FATURA.motivo]: mensagem }, tentativa };
    }
    return { erro: mensagem, tentativa };
  }

  return { salvo: true, tentativa };
}
