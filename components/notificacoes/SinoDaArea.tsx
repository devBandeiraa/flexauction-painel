import * as React from 'react';
import { Sino } from './Sino';
import { sessaoDaArea } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import {
  contarNaoLidas,
  rotaDaArea,
  SemCaixaDeEntradaError,
} from '@/lib/notificacoes/notificacoes';
import type { AreaNotificacao } from '@/lib/notificacoes/catalogo';

export type SinoDaAreaProps = {
  area: AreaNotificacao;
  /** Caminho da tela atual, para marcar o sino quando a caixa está aberta. */
  caminhoAtual?: string;
};

/**
 * O sino com a contagem desta sessão, lido no servidor.
 *
 * Mora aqui, e não em cada página, porque o sino é parte da moldura: passá-lo
 * como propriedade obrigaria as trinta e sete telas que montam `MolduraPainel`
 * ou `MolduraCentral` a repetir a mesma leitura, e a tela nova que esquecesse a
 * propriedade perderia o sino sem ninguém notar.
 *
 * `renovar: false`: a moldura é desenhada no meio do render de uma página que
 * **já** leu a sessão e já renovou a janela de inatividade. Renovar de novo
 * seria uma segunda escrita no banco por página, sem efeito nenhum.
 *
 * Sessão sem caixa de entrada (sem vínculo ativo, ou cliente sem empresa) não
 * ganha sino: ela não tem caixa para abrir, e um sino zerado prometeria uma
 * tela que vai recusar.
 */
export function SinoDaArea({ area, caminhoAtual }: SinoDaAreaProps) {
  const leitura = sessaoDaArea(area === 'PAINEL' ? 'PAINEL' : 'CENTRAL', new Date(), {
    renovar: false,
  });
  if (!leitura.ok) return null;

  const rota = rotaDaArea(area);
  let naoLidas = 0;
  try {
    naoLidas = contarNaoLidas(banco(), leitura.ctx);
  } catch (erro) {
    if (erro instanceof SemCaixaDeEntradaError) return null;
    throw erro;
  }

  return <Sino naoLidas={naoLidas} href={rota} atual={caminhoAtual === rota} />;
}
