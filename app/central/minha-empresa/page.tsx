import type { Metadata } from 'next';
import type * as React from 'react';
import Link from 'next/link';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { DadosDaEmpresa } from '@/components/central/DadosDaEmpresa';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { podeLerCadastro } from '@/lib/cadastro/guardas';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { meuCadastro, UFS } from '@/lib/central/meu-cadastro';
import { banco } from '@/lib/db/driver';
import { CAMPOS_SENSIVEIS } from '@/lib/cadastro/dados-sensiveis';
import {
  podeSolicitarAlteracao,
  solicitacoesDaEmpresa,
} from '@/lib/cadastro/solicitacoes-cadastrais';
import { sairDaCentral } from '../acoes';
import {
  cancelarPedidoCadastral,
  pedirAlteracaoCadastral,
  salvarDadosDaEmpresa,
} from './acoes';

export const metadata: Metadata = {
  title: 'Minha empresa',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const ROTA_CADASTRO = '/central/cadastro';
const ROTA = '/central/minha-empresa';

/**
 * Minha empresa: a ficha vigente da empresa, em leitura e em edição (seção 5.2).
 *
 * A página não monta consulta nenhuma. Pede duas leituras com guarda e recorte
 * por dentro (D-250, D-252) — `identidadeDaCentral` para o cabeçalho e
 * `meuCadastro` para o conteúdo — e passa a action adiante. Quem decide o que é
 * editável é o serviço, não a tela: `podeEditar` vem dele.
 */
export default function MinhaEmpresaPage() {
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

  // A biblioteca recusa a leitura sem `cadastro.ler`; aqui a recusa vira texto,
  // porque a pessoa está autenticada — só não tem esta permissão. O item nem
  // aparece na navegação dela, então chegar aqui é ter digitado o endereço.
  if (!podeLerCadastro(ctx)) {
    return moldura(
      <div className="space-y-6">
        <CabecalhoTarefa
          titulo="Você não vê os dados da empresa"
          apoio="A sua conta está ativa, mas estes dados não fazem parte do seu perfil."
        />
        <Aviso tom="informacao">
          O seu perfil ({identidade.usuario.papel}) não inclui a permissão de ver o cadastro da
          empresa. Quem administra a conta da sua empresa na Central pode ajustar o seu perfil.
        </Aviso>
        <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
          Ir para a Central
        </Link>
      </div>,
    );
  }

  return moldura(
    <DadosDaEmpresa
      dados={meuCadastro(db, ctx)}
      acao={salvarDadosDaEmpresa}
      tokenCsrf={tokenCsrf}
      ufs={UFS}
      rotaDoCadastro={ROTA_CADASTRO}
      pedidos={solicitacoesDaEmpresa(db, ctx)}
      camposSensiveis={CAMPOS_SENSIVEIS.map((campo) => ({
        valor: campo.coluna,
        rotulo: campo.rotulo,
        ajuda: campo.ajuda,
        limite: campo.limite,
      }))}
      podePedirAlteracao={podeSolicitarAlteracao(ctx)}
      acaoPedido={pedirAlteracaoCadastral}
      acaoCancelamento={cancelarPedidoCadastral}
    />,
  );
}
