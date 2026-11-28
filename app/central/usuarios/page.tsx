import type { Metadata } from 'next';
import type * as React from 'react';
import Link from 'next/link';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { UsuariosDaEmpresa } from '@/components/central/UsuariosDaEmpresa';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { meusUsuarios } from '@/lib/central/usuarios';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';
import {
  agirSobreMembro,
  cancelarConviteDaEmpresa,
  convidarParaAEmpresa,
  definirPerfilNaEmpresa,
} from './acoes';

export const metadata: Metadata = {
  title: 'Usuários da empresa',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const ROTA = '/central/usuarios';

/**
 * Usuários e permissões da empresa (seção 5.3, tarefa 4.8).
 *
 * A página não monta consulta nenhuma. Pede duas leituras com guarda e recorte
 * por dentro (D-250, D-252) — `identidadeDaCentral` para o cabeçalho e
 * `meusUsuarios` para o conteúdo — e passa as actions adiante. Quem decide o
 * que é editável é o serviço: `podeGerenciar` vem dele.
 */
export default function UsuariosPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);
  const tokenCsrf = tokenCsrfDaPagina('CENTRAL', sessao.id);

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, ROTA, {
        temSegundoFator: identidade.temSegundoFator,
      })}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrf}
    >
      {conteudo}
    </MolduraCentral>
  );

  // O serviço recusa a leitura sem `usuario.ler`; aqui a recusa vira texto,
  // porque a pessoa está autenticada — só não tem esta permissão. O item nem
  // aparece na navegação dela, então chegar aqui é ter digitado o endereço.
  if (!pode(ctx, 'usuario.ler')) {
    return moldura(
      <div className="space-y-6">
        <CabecalhoTarefa
          titulo="Você não vê quem tem acesso"
          apoio="A sua conta está ativa, mas esta lista não faz parte do seu perfil."
        />
        <Aviso tom="informacao">
          O seu perfil ({identidade.usuario.papel}) não inclui a permissão de ver os usuários da
          empresa. Quem administra a conta da sua empresa na Central pode ajustar o seu perfil.
        </Aviso>
        <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
          Ir para a Central
        </Link>
      </div>,
    );
  }

  return moldura(
    <UsuariosDaEmpresa
      dados={meusUsuarios(db, ctx)}
      acaoConvidar={convidarParaAEmpresa}
      acaoCancelarConvite={cancelarConviteDaEmpresa}
      acaoPerfil={definirPerfilNaEmpresa}
      acaoMembro={agirSobreMembro}
      tokenCsrf={tokenCsrf}
    />,
  );
}
