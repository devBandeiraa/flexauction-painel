import type { Metadata } from 'next';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { InfraestruturaDaEmpresa } from '@/components/central/InfraestruturaDaEmpresa';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import {
  minhaInfraestrutura,
  podeVerInfraestrutura,
  ROTA_INFRA_CENTRAL,
} from '@/lib/central/infraestrutura';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';

export const metadata: Metadata = {
  title: 'Infraestrutura contratada',
  // Configuração dos ambientes da empresa: área autenticada, fora do índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Infraestrutura contratada, na Central (seção 5.6; tarefa 6.4).
 *
 * A conferência de permissão tem desvio próprio **antes** da leitura porque
 * `minhaInfraestrutura` lança sem `infra.ler`, e lançar aqui viraria 500 para um
 * perfil legítimo — há perfil da empresa que vê o cadastro e não vê a
 * infraestrutura. A frase nomeia a permissão que falta e quem a concede, como
 * nas telas irmãs.
 */
export default function InfraestruturaPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_INFRA_CENTRAL);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);
  const moldura = {
    empresa: identidade.empresa,
    usuario: { nome: identidade.usuario.nome, papel: identidade.usuario.papel },
    navegacao: navegacaoDaCentral(ctx, ROTA_INFRA_CENTRAL, {
      temSegundoFator: identidade.temSegundoFator,
    }),
    acaoSair: sairDaCentral,
    tokenCsrf: tokenCsrfDaPagina('CENTRAL', sessao.id),
  };

  if (!podeVerInfraestrutura(ctx)) {
    return (
      <MolduraCentral {...moldura}>
        <Aviso tom="informacao" titulo="Esta página mostra a infraestrutura da empresa">
          O seu perfil ({identidade.usuario.papel}) não inclui acesso à infraestrutura contratada.
          Quem administra a conta na Central pode ajustar isso.
        </Aviso>
      </MolduraCentral>
    );
  }

  return (
    <MolduraCentral {...moldura}>
      <InfraestruturaDaEmpresa dados={minhaInfraestrutura(db, ctx)} />
    </MolduraCentral>
  );
}
