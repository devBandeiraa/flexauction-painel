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
import type { Contexto } from '@/lib/tenant/contexto';
import type { Banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';

/**
 * Moldura comum das três telas de suporte da Central.
 *
 * Existe porque as três repetem a mesma abertura — sessão, identidade,
 * navegação, token de CSRF e a recusa de quem não tem `suporte.ler` — e três
 * cópias disso são três lugares onde a guarda pode divergir. A regra continua
 * sendo do servidor: a biblioteca recusa a leitura sem a permissão, e aqui a
 * recusa só vira texto, porque a pessoa está autenticada.
 */
export type AberturaDeSuporte = {
  db: Banco;
  ctx: Contexto;
  tokenCsrf: string;
  moldura: (conteudo: React.ReactNode) => React.ReactElement;
  /** Tela de recusa pronta, quando o perfil não vê chamado. */
  semPermissao: React.ReactElement | null;
};

export function abrirTelaDeSuporte(caminho: string): AberturaDeSuporte {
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

  const semPermissao = pode(ctx, 'suporte.ler')
    ? null
    : moldura(
        <div className="space-y-6">
          <CabecalhoTarefa
            titulo="Você não vê os chamados da empresa"
            apoio="A sua conta está ativa, mas o atendimento da sua empresa não faz parte do seu perfil."
          />
          <Aviso tom="informacao">
            O seu perfil ({identidade.usuario.papel}) não inclui a permissão de ver os chamados
            abertos no suporte da Flex. Quem administra a conta da sua empresa na Central pode
            ajustar o seu perfil.
          </Aviso>
          <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
            Ir para a Central
          </Link>
        </div>,
      );

  return { db, ctx, tokenCsrf, moldura, semPermissao };
}

