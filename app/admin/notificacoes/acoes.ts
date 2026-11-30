'use server';

import {
  processarLeitura,
  processarLeituraDeTodas,
  processarPreferencias,
} from '@/lib/notificacoes/fluxo';
import type { EstadoLeitura, EstadoPreferencias } from '@/lib/notificacoes/tela-tipos';

/**
 * As três mutações da caixa de notificações do Painel (tarefa 7.7, seção 6.10).
 *
 * Só repassam para o fluxo, com a área fixa no código desta pasta: sessão,
 * CSRF, destinatário, recorte por empresa e trilha moram em `lib/`, que o teste
 * alcança sem simular o framework.
 */
const AREA = 'PAINEL' as const;

export async function marcarNotificacaoDoPainel(
  _anterior: EstadoLeitura,
  dados: FormData,
): Promise<EstadoLeitura> {
  return processarLeitura(AREA, dados);
}

export async function marcarTodasDoPainel(
  _anterior: EstadoLeitura,
  dados: FormData,
): Promise<EstadoLeitura> {
  return processarLeituraDeTodas(AREA, dados);
}

export async function salvarPreferenciasDoPainel(
  _anterior: EstadoPreferencias,
  dados: FormData,
): Promise<EstadoPreferencias> {
  return processarPreferencias(AREA, dados);
}
