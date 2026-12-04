import type * as React from 'react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { banco, type Banco } from '@/lib/db/driver';
import { PERMISSAO_LEITURA } from '@/lib/releases/releases';
import type { Contexto } from '@/lib/tenant/contexto';
import { sairDoPainel } from '../acoes';

/**
 * Moldura comum da lista e da ficha de versões (tarefa 6.16).
 *
 * Existe pelo mesmo motivo da moldura da implantação: as duas telas repetem a
 * mesma abertura — sessão, identidade, navegação, token de CSRF e a recusa de
 * quem não tem `infra.ler` — e duas cópias disso são dois lugares onde a guarda
 * pode divergir. A regra continua sendo do servidor:
 * `lib/releases/releases.ts` recusa a leitura sem escopo e sem permissão, e
 * aqui a recusa só vira texto, porque a pessoa está autenticada.
 */
export type AberturaDasReleases = {
  db: Banco;
  ctx: Contexto;
  tokenCsrf: string;
  /** `trilha`: último passo da trilha da barra superior, o título da tela. */
  moldura: (conteudo: React.ReactNode, trilha?: string) => React.ReactElement;
  /** Tela de recusa pronta, quando o perfil não vê as versões. */
  semPermissao: React.ReactElement | null;
};

export function abrirTelaDasReleases(caminho: string): AberturaDasReleases {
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

  // A frase nomeia esta tela, e não "infraestrutura" em geral: mensagem
  // genérica de sem permissão manda a pessoa pedir ao administrador a
  // permissão errada — defeito já corrigido uma vez em `borda-painel.ts`.
  const semPermissao = pode(ctx, PERMISSAO_LEITURA)
    ? null
    : moldura(
        <Aviso tom="informacao" titulo="Você não acessa as versões">
          O seu perfil ({nomeDoPapel}) não inclui a permissão de ver a infraestrutura dos clientes.
          As versões do produto dizem o que cada ambiente está rodando, então elas ficam com o time
          técnico, com o suporte e com o administrador master. Para pedir acesso, fale com um deles.
        </Aviso>,
      );

  return { db, ctx, tokenCsrf, moldura, semPermissao };
}
