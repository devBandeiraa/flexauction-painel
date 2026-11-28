import type { Metadata } from 'next';
import type * as React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { ContratoDaEmpresa } from '@/components/central/ContratoDaEmpresa';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { meuContrato, ROTA_CONTRATOS_CENTRAL } from '@/lib/central/contratos';
import { DECLARACAO_ACEITE_CENTRAL } from '@/lib/contratos/aceite-central';
import { avisoDeFormalizacaoAtual } from '@/lib/integracoes/assinatura-eletronica';
import { ROTA_ARQUIVO_CONTRATO } from '@/lib/contratos/rotas-arquivo';
import {
  eMotivoRecusaEntrega,
  mensagemRecusaEntrega,
} from '@/lib/contratos/entrega-contrato';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../../acoes';
import { aceitarContratoNaCentral } from '../acoes';

export const metadata: Metadata = {
  title: 'Contrato · Central do Cliente',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * A ficha de um contrato na Central (seção 5.4; tarefa 4.10).
 *
 * `meuContrato` devolve `null` para contrato de outra empresa, excluído,
 * rascunho ou id inexistente, e a página responde 404 nos quatro casos: a
 * resposta tem de ser a mesma, senão ela diz quais ids existem (D-104).
 *
 * A declaração do aceite vem do servidor para o componente, e não é escrita na
 * tela: ela é a frase que fica gravada na evidência, e uma segunda cópia no
 * componente divergiria da gravada no primeiro ajuste de texto.
 */
export default function ContratoDaCentralPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: { aviso?: string };
}) {
  const caminho = `${ROTA_CONTRATOS_CENTRAL}/${params.id}`;
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', caminho);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);
  const tokenCsrf = tokenCsrfDaPagina('CENTRAL', sessao.id);

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, ROTA_CONTRATOS_CENTRAL, {
        temSegundoFator: identidade.temSegundoFator,
      })}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrf}
    >
      {conteudo}
    </MolduraCentral>
  );

  if (!pode(ctx, 'contrato.ler')) {
    return moldura(
      <div className="space-y-6">
        <CabecalhoTarefa
          titulo="Você não vê os contratos"
          apoio="A sua conta está ativa, mas os contratos não fazem parte do seu perfil."
        />
        <Aviso tom="informacao">
          O seu perfil ({identidade.usuario.papel}) não inclui a permissão de ver os contratos da
          empresa. Quem administra a conta da sua empresa na Central pode ajustar o seu perfil.
        </Aviso>
        <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
          Ir para a Central
        </Link>
      </div>,
    );
  }

  const ficha = meuContrato(db, ctx, params.id);
  if (!ficha) notFound();

  // A rota do arquivo devolve a pessoa para cá com o motivo da recusa. A frase
  // é montada no servidor, do catálogo fechado de motivos: texto vindo da URL
  // não entra na tela, e motivo desconhecido não vira aviso nenhum.
  const aviso = avisoDoArquivo(searchParams?.aviso);

  return moldura(
    <>
      {aviso ? (
        <Aviso tom="erro" urgente titulo="Não foi possível abrir o documento" className="mb-7">
          <p>{aviso}</p>
        </Aviso>
      ) : null}
      <ContratoDaEmpresa
      ficha={ficha}
      declaracao={DECLARACAO_ACEITE_CENTRAL}
      avisoFormalizacao={avisoDeFormalizacaoAtual()}
      rotaArquivo={ROTA_ARQUIVO_CONTRATO}
        acaoAceitar={aceitarContratoNaCentral}
        tokenCsrf={tokenCsrf}
      />
    </>,
  );
}

/** Só motivo do catálogo vira frase. Valor estranho na URL é ignorado. */
function avisoDoArquivo(valor: string | undefined): string | null {
  if (!valor) return null;
  return eMotivoRecusaEntrega(valor) ? mensagemRecusaEntrega(valor) : null;
}
