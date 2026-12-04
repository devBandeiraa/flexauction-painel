import type * as React from 'react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { banco, type Banco } from '@/lib/db/driver';
import { PERMISSAO_LEITURA_FILA } from '@/lib/suporte/fila';
import type { Contexto } from '@/lib/tenant/contexto';
import { sairDoPainel } from '../acoes';

/**
 * Moldura comum das duas telas da fila de suporte (tarefa 6.13).
 *
 * Existe porque as duas repetem a mesma abertura — sessão, identidade,
 * navegação, token de CSRF e a recusa de quem não tem `suporte.ler` — e duas
 * cópias disso são dois lugares onde a guarda pode divergir. A regra continua
 * sendo do servidor: `lib/suporte/fila.ts` recusa a leitura sem escopo e sem
 * permissão, e aqui a recusa só vira texto, porque a pessoa está autenticada.
 */
export type AberturaDaFila = {
  db: Banco;
  ctx: Contexto;
  tokenCsrf: string;
  /** `trilha`: último passo da trilha da barra superior, o título da tela. */
  moldura: (conteudo: React.ReactNode, trilha?: string) => React.ReactElement;
  /** Tela de recusa pronta, quando o perfil não vê a fila. */
  semPermissao: React.ReactElement | null;
};

/**
 * O que a recusa diz, quando a tela não é a fila.
 *
 * As telas de conteúdo de ajuda (tarefa 6.14) exigem a mesma `suporte.ler` e
 * abrem a mesma moldura, mas recusar com "você não acessa a fila de chamados"
 * mandaria a pessoa pedir acesso à tela errada — o defeito que
 * `lib/painel/porteiro.ts` documenta sobre mensagem genérica.
 */
export type RecusaDaTela = { titulo: string; texto: React.ReactNode };

export function abrirTelaDaFila(caminho: string, recusa?: RecusaDaTela): AberturaDaFila {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', caminho);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const tokenCsrf = tokenCsrfDaPagina('PAINEL', sessao.id);
  const nomeDoPapel = papel?.nome ?? ctx.papel;

  const moldura = (conteudo: React.ReactNode, trilha?: string) => (
    <MolduraPainel
      usuario={{ nome: usuario?.nome ?? '—', papel: nomeDoPapel }}
      navegacao={navegacaoDoPainel(ctx, caminho)}
      acaoSair={sairDoPainel}
      tokenCsrf={tokenCsrf}
      trilha={trilha}
    >
      {conteudo}
    </MolduraPainel>
  );

  const semPermissao = pode(ctx, PERMISSAO_LEITURA_FILA)
    ? null
    : moldura(
        recusa ? (
          <Aviso tom="informacao" titulo={recusa.titulo}>
            {recusa.texto}
          </Aviso>
        ) : (
          <Aviso tom="informacao" titulo="Você não acessa a fila de chamados">
            O seu perfil ({nomeDoPapel}) não inclui a permissão de ver os chamados dos clientes. A
            fila mostra o que cada empresa relatou à Flex, com anexo e comentário de equipe, então
            ela fica com o time de suporte e com o administrador master. Para pedir acesso, fale
            com um deles.
          </Aviso>
        ),
      );

  return { db, ctx, tokenCsrf, moldura, semPermissao };
}
