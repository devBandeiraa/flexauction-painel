import type { Metadata } from 'next';
import type * as React from 'react';
import Link from 'next/link';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { DadosDeCobranca } from '@/components/central/DadosDeCobranca';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import {
  lerDadosDeCobranca,
  podeVerDadosDeCobranca,
  ROTA_COBRANCA_CENTRAL,
  UFS,
} from '@/lib/central/dados-cobranca';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';
import { salvarDadosDeCobranca } from './acoes';

export const metadata: Metadata = {
  title: 'Dados de cobrança',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Dados de cobrança e contato financeiro da empresa (seção 5.5, tarefa 5.9).
 *
 * A página não monta consulta nenhuma. Pede duas leituras com guarda e recorte
 * por dentro (D-250, D-252) — `identidadeDaCentral` para o cabeçalho e
 * `lerDadosDeCobranca` para o conteúdo — e passa a action adiante. Quem decide
 * o que é editável é o serviço: `podeEditar` vem dele.
 */
export default function CobrancaPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_COBRANCA_CENTRAL);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);
  const tokenCsrf = tokenCsrfDaPagina('CENTRAL', sessao.id);

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, ROTA_COBRANCA_CENTRAL, {
        temSegundoFator: identidade.temSegundoFator,
      })}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrf}
    >
      {conteudo}
    </MolduraCentral>
  );

  // A biblioteca recusa a leitura sem `financeiro.ler`; aqui a recusa vira
  // texto, porque a pessoa está autenticada — só não tem esta permissão. O item
  // nem aparece na navegação dela, então chegar aqui é ter digitado o endereço.
  if (!podeVerDadosDeCobranca(ctx)) {
    return moldura(
      <div className="space-y-6">
        <CabecalhoTarefa
          titulo="Você não vê os dados de cobrança"
          apoio="A sua conta está ativa, mas estes dados não fazem parte do seu perfil."
        />
        <Aviso tom="informacao">
          O seu perfil ({identidade.usuario.papel}) não inclui a permissão de ver o financeiro da
          empresa. Quem administra a conta da sua empresa na Central pode ajustar o seu perfil.
        </Aviso>
        <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
          Ir para a Central
        </Link>
      </div>,
    );
  }

  return moldura(
    <DadosDeCobranca
      dados={lerDadosDeCobranca(db, ctx)}
      ufs={UFS}
      acaoSalvar={salvarDadosDeCobranca}
      tokenCsrf={tokenCsrf}
    />,
  );
}
