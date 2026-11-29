import type * as React from 'react';
import Link from 'next/link';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { banco } from '@/lib/db/driver';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { PERMISSAO_LEITURA_CONTEUDO } from '@/lib/suporte/conteudo';
import type { Contexto } from '@/lib/tenant/contexto';
import type { Banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';

/**
 * Moldura comum das duas telas de ajuda da Central — a lista e o verbete
 * (tarefa 6.14).
 *
 * Mesmo desenho da moldura do suporte: sessão, identidade, navegação, token de
 * CSRF e a recusa de quem não tem `suporte.ler` em um lugar só. A regra
 * continua sendo do servidor — `lib/suporte/conteudo.ts` recusa a leitura sem
 * escopo e sem permissão, e aqui a recusa só vira texto, porque a pessoa está
 * autenticada.
 */
export type AberturaDeAjuda = {
  db: Banco;
  ctx: Contexto;
  moldura: (conteudo: React.ReactNode) => React.ReactElement;
  /** Tela de recusa pronta, quando o perfil não vê o suporte da empresa. */
  semPermissao: React.ReactElement | null;
};

export function abrirTelaDeAjuda(caminho: string): AberturaDeAjuda {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', caminho);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);
  const tokenCsrf = tokenCsrfDaPagina('CENTRAL', sessao.id);

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, caminho, {
        temSegundoFator: identidade.temSegundoFator,
      })}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrf}
    >
      {conteudo}
    </MolduraCentral>
  );

  const semPermissao = pode(ctx, PERMISSAO_LEITURA_CONTEUDO)
    ? null
    : moldura(
        <div className="space-y-6">
          <CabecalhoTarefa
            titulo="Você não vê a ajuda da empresa"
            apoio="A sua conta está ativa, mas o atendimento da sua empresa não faz parte do seu perfil."
          />
          <Aviso tom="informacao">
            A ajuda reúne os comunicados que a Flex envia à sua empresa e a base de conhecimento do
            produto — o mesmo recorte dos chamados, e por isso a mesma permissão. Quem administra a
            conta da sua empresa na Central pode ajustar o seu perfil.
          </Aviso>
          <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
            Ir para a Central
          </Link>
        </div>,
      );

  return { db, ctx, moldura, semPermissao };
}
