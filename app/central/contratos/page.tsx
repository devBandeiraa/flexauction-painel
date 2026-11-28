import type { Metadata } from 'next';
import type * as React from 'react';
import Link from 'next/link';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { ContratosDaEmpresa } from '@/components/central/ContratosDaEmpresa';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { meusContratos, ROTA_CONTRATOS_CENTRAL } from '@/lib/central/contratos';
import { eMotivoRecusaEntrega, mensagemRecusaEntrega } from '@/lib/contratos/entrega-contrato';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';

export const metadata: Metadata = {
  title: 'Contratos da empresa',
  // Condições contratuais e evidência de aceite: fora do índice dos buscadores.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Lista de contratos da empresa (seção 5.4; tarefa 4.10).
 *
 * A página não monta consulta nenhuma: pede duas leituras com guarda e recorte
 * por dentro (D-250, D-252) e desenha. Quem decide o que é editável é o
 * serviço — `podeAceitar` vem dele.
 */
export default function ContratosPage({
  searchParams,
}: {
  searchParams?: { aviso?: string };
}) {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_CONTRATOS_CENTRAL);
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

  // O serviço recusa a leitura sem `contrato.ler`; aqui a recusa vira texto,
  // porque a pessoa está autenticada — só não tem esta permissão. O item nem
  // aparece na navegação dela, então chegar aqui é ter digitado o endereço.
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

  // A rota do arquivo devolve a pessoa para cá quando o contrato pedido não é
  // alcançável — ali a ficha responderia 404, e o aviso se perderia no caminho.
  // A frase vem do catálogo fechado de motivos: texto da URL não entra na tela.
  const aviso = searchParams?.aviso;
  const frase = eMotivoRecusaEntrega(aviso) ? mensagemRecusaEntrega(aviso) : null;

  return moldura(
    <>
      {frase ? (
        <Aviso tom="erro" urgente titulo="Não foi possível abrir o documento" className="mb-7">
          <p>{frase}</p>
        </Aviso>
      ) : null}
      <ContratosDaEmpresa dados={meusContratos(db, ctx)} />
    </>,
  );
}
