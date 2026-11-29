/**
 * Borda de servidor das mutações das versões (seção 6.9; tarefa 6.16).
 *
 * É a costura entre o formulário do Painel e `lib/releases/releases.ts`:
 * confere a sessão e o porteiro de mutação (CSRF), lê as partes do `FormData` e
 * devolve o estado que a tela redesenha. Nenhuma regra mora aqui — permissão,
 * escopo, transições válidas, limite de texto, agendamento no futuro e trilha
 * são do serviço, que o teste alcança sem simular o framework.
 */
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import {
  agendarAtualizacao,
  mudarEstadoDaAtualizacao,
  removerNota,
  salvarNota,
  salvarRelease,
  MENSAGEM_RECUSA_RELEASE,
  type ResultadoRelease,
} from './releases.ts';
import { CAMPOS_RELEASE, type EstadoReleaseTela } from './releases-tipos.ts';

export { CAMPOS_RELEASE, SEM_AMBIENTE } from './releases-tipos.ts';
export type { EstadoReleaseTela } from './releases-tipos.ts';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Traduz a recusa do serviço para a tela, com erro de campo quando houver. */
function recusaParaTela(resultado: Extract<ResultadoRelease, { ok: false }>): {
  erro?: string;
  campos?: Record<string, string>;
} {
  const campos = resultado.campos ?? {};
  // Com erro de campo, a faixa geral sairia repetindo o óbvio acima do campo
  // que já o diz.
  return Object.keys(campos).length > 0
    ? { campos }
    : { erro: MENSAGEM_RECUSA_RELEASE[resultado.motivo] };
}

export async function processarRelease(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoReleaseTela> {
  const valores = {
    [CAMPOS_RELEASE.versao]: texto(dados, CAMPOS_RELEASE.versao),
    [CAMPOS_RELEASE.tipo]: texto(dados, CAMPOS_RELEASE.tipo),
    [CAMPOS_RELEASE.resumo]: texto(dados, CAMPOS_RELEASE.resumo),
    [CAMPOS_RELEASE.publicadoEm]: texto(dados, CAMPOS_RELEASE.publicadoEm),
    [CAMPOS_RELEASE.rollback]: texto(dados, CAMPOS_RELEASE.rollback),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = salvarRelease(
    porteiro.db,
    porteiro.ctx,
    {
      id: texto(dados, CAMPOS_RELEASE.release),
      versao: valores[CAMPOS_RELEASE.versao]!,
      tipo: valores[CAMPOS_RELEASE.tipo]!,
      resumo: valores[CAMPOS_RELEASE.resumo]!,
      publicadoEm: valores[CAMPOS_RELEASE.publicadoEm]!,
      estrategiaRollback: valores[CAMPOS_RELEASE.rollback]!,
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return { feito: resultado.feito ?? 'Versão gravada.', tentativa };
}

export async function processarNota(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoReleaseTela> {
  const id = texto(dados, CAMPOS_RELEASE.nota);
  const valores = {
    [CAMPOS_RELEASE.tipoNota]: texto(dados, CAMPOS_RELEASE.tipoNota),
    [CAMPOS_RELEASE.tituloNota]: texto(dados, CAMPOS_RELEASE.tituloNota),
    [CAMPOS_RELEASE.detalheNota]: texto(dados, CAMPOS_RELEASE.detalheNota),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = salvarNota(
    porteiro.db,
    porteiro.ctx,
    {
      releaseId: texto(dados, CAMPOS_RELEASE.release),
      id,
      tipo: valores[CAMPOS_RELEASE.tipoNota]!,
      titulo: valores[CAMPOS_RELEASE.tituloNota]!,
      detalhe: valores[CAMPOS_RELEASE.detalheNota]!,
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return {
    feito: resultado.feito ?? (id === '' ? 'Nota acrescentada.' : 'Nota atualizada.'),
    tentativa,
  };
}

export async function processarRemocaoDeNota(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoReleaseTela> {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const resultado = removerNota(
    porteiro.db,
    porteiro.ctx,
    {
      releaseId: texto(dados, CAMPOS_RELEASE.release),
      id: texto(dados, CAMPOS_RELEASE.nota),
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), tentativa };

  return { feito: resultado.feito ?? 'Nota retirada da versão.', tentativa };
}

export async function processarAgendamento(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoReleaseTela> {
  const valores = {
    [CAMPOS_RELEASE.empresa]: texto(dados, CAMPOS_RELEASE.empresa),
    [CAMPOS_RELEASE.ambiente]: texto(dados, CAMPOS_RELEASE.ambiente),
    [CAMPOS_RELEASE.agendadoPara]: texto(dados, CAMPOS_RELEASE.agendadoPara),
    [CAMPOS_RELEASE.observacao]: texto(dados, CAMPOS_RELEASE.observacao),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = agendarAtualizacao(
    porteiro.db,
    porteiro.ctx,
    {
      releaseId: texto(dados, CAMPOS_RELEASE.release),
      organizacaoId: valores[CAMPOS_RELEASE.empresa]!,
      environmentId: valores[CAMPOS_RELEASE.ambiente]!,
      agendadoPara: valores[CAMPOS_RELEASE.agendadoPara]!,
      observacao: valores[CAMPOS_RELEASE.observacao]!,
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return { feito: resultado.feito ?? 'Atualização agendada.', tentativa };
}

export async function processarEstadoDaAtualizacao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoReleaseTela> {
  const valores = {
    [CAMPOS_RELEASE.estado]: texto(dados, CAMPOS_RELEASE.estado),
    [CAMPOS_RELEASE.causa]: texto(dados, CAMPOS_RELEASE.causa),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = mudarEstadoDaAtualizacao(
    porteiro.db,
    porteiro.ctx,
    {
      releaseId: texto(dados, CAMPOS_RELEASE.release),
      id: texto(dados, CAMPOS_RELEASE.atualizacao),
      estado: valores[CAMPOS_RELEASE.estado]!,
      causaFalha: valores[CAMPOS_RELEASE.causa]!,
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return { feito: resultado.feito ?? 'Estado da atualização gravado.', tentativa };
}
