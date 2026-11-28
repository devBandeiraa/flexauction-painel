import type { Metadata } from 'next';
import type * as React from 'react';
import Link from 'next/link';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { DocumentosDaEmpresa } from '@/components/central/DocumentosDaEmpresa';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { meusDocumentos, ROTA_DOCUMENTOS_CENTRAL } from '@/lib/central/documentos';
import {
  mensagemRecusaAcesso,
  ROTA_ARQUIVO,
  type MotivoRecusaAcesso,
} from '@/lib/documentos/acesso';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';
import { enviarDocumentoDaEmpresa } from './acoes';

export const metadata: Metadata = {
  title: 'Documentos da empresa',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Motivos que a rota do arquivo devolve na URL quando a abertura não acontece.
 *
 * Lista fechada, como no passo do cadastro: o parâmetro vem da URL, então vem
 * de quem quiser. Valor fora da lista é ignorado em silêncio — ecoar texto de
 * parâmetro na tela é como se planta mensagem falsa numa página de verdade.
 */
const MOTIVOS: readonly MotivoRecusaAcesso[] = [
  'link_invalido',
  'sem_permissao',
  'sem_permissao_sensivel',
  'nao_encontrado',
  'arquivo_nao_liberado',
  'arquivo_indisponivel',
];

function avisoDaUrl(valor: string | string[] | undefined): string | null {
  const motivo = Array.isArray(valor) ? valor[0] : valor;
  if (!motivo) return null;
  const conhecido = MOTIVOS.find((m) => m === motivo);
  return conhecido ? mensagemRecusaAcesso(conhecido) : null;
}

/**
 * Documentos da empresa na Central (seção 5.2, tarefa 4.7).
 *
 * A página não monta consulta nenhuma: pede duas leituras com guarda e recorte
 * por dentro (D-250, D-252) — `identidadeDaCentral` para o cabeçalho e
 * `meusDocumentos` para o conteúdo — e passa a action adiante. Quem decide o
 * que é enviável é o serviço: `podeEnviar` vem dele.
 *
 * O link do arquivo leva `?volta=` para que a recusa da rota caia **aqui**, e
 * não no passo de documentos do cadastro, que pode nem existir para esta
 * empresa.
 */
export default function DocumentosDaEmpresaPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_DOCUMENTOS_CENTRAL);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);
  const tokenCsrf = tokenCsrfDaPagina('CENTRAL', sessao.id);

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, ROTA_DOCUMENTOS_CENTRAL, {
        temSegundoFator: identidade.temSegundoFator,
      })}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrf}
    >
      {conteudo}
    </MolduraCentral>
  );

  // A biblioteca recusa a leitura sem `documento.ler`; aqui a recusa vira
  // texto, porque a pessoa está autenticada — só não tem esta permissão. O item
  // nem aparece na navegação dela, então chegar aqui é ter digitado o endereço.
  if (!pode(ctx, 'documento.ler')) {
    return moldura(
      <div className="space-y-6">
        <CabecalhoTarefa
          titulo="Você não vê os documentos da empresa"
          apoio="A sua conta está ativa, mas estes arquivos não fazem parte do seu perfil."
        />
        <Aviso tom="informacao">
          O seu perfil ({identidade.usuario.papel}) não inclui a permissão de ver os documentos da
          empresa. Quem administra a conta da sua empresa na Central pode ajustar o seu perfil.
        </Aviso>
        <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
          Ir para a Central
        </Link>
      </div>,
    );
  }

  const dados = meusDocumentos(db, ctx);
  const aviso = avisoDaUrl(searchParams?.aviso);

  return moldura(
    <div className="space-y-7">
      <CabecalhoTarefa
        titulo="Documentos"
        apoio="Os documentos que a sua empresa mantém na Flex: o que já foi aprovado, o que está em análise e o que precisa de cópia nova."
      />

      {aviso ? (
        <Aviso tom="erro" urgente>
          {aviso}
        </Aviso>
      ) : null}

      <DocumentosDaEmpresa
        dados={dados}
        acaoEnviar={enviarDocumentoDaEmpresa}
        tokenCsrf={tokenCsrf}
        rotaArquivo={`${ROTA_ARQUIVO}?volta=${encodeURIComponent(ROTA_DOCUMENTOS_CENTRAL)}`}
      />
    </div>,
  );
}
