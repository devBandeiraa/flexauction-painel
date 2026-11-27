import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { IdentidadeNoCadastro } from '@/components/central/IdentidadeNoCadastro';
import { ListaDocumentos } from '@/components/cadastro/ListaDocumentos';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { banco } from '@/lib/db/driver';
import { SemAcessoAoCadastro } from '@/components/cadastro/SemAcessoAoCadastro';
import { pode } from '@/lib/auth/rbac';
import { podeLerCadastro } from '@/lib/cadastro/guardas';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { cadastroAberto } from '@/lib/cadastro/dados-empresa';
import {
  conclusoesDoLead,
  proximoPassoComTela,
  ROTA_DOCUMENTOS,
  ROTA_EMPRESA,
  trilha,
} from '@/lib/cadastro/passos';
import { visaoDosDocumentos } from '@/lib/cadastro/visao-documentos';
import {
  mensagemRecusaAcesso,
  ROTA_ARQUIVO,
  type MotivoRecusaAcesso,
} from '@/lib/documentos/acesso';
import { rotuloPublico } from '@/lib/dominio/lead-status';
import { enviarDocumentoDoCadastro } from './acoes';

export const metadata: Metadata = {
  title: 'Documentos do cadastro',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Motivos que a rota do arquivo devolve na URL quando a abertura não acontece.
 *
 * Lista fechada: o parâmetro vem da URL, então vem de quem quiser. Valor fora
 * da lista é ignorado em silêncio — ecoar texto de parâmetro na tela é como se
 * planta mensagem falsa numa página de verdade.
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

export default function PassoDocumentosPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const { ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_DOCUMENTOS);
  // A biblioteca recusa a leitura sem `cadastro.ler` (D-278); aqui a recusa
  // vira texto, porque a pessoa está autenticada — só não tem esta permissão.
  if (!podeLerCadastro(ctx)) return <SemAcessoAoCadastro papel={ctx.papel} />;
  const db = banco();

  // O cadastro vem da organização da sessão, como no passo da empresa: nenhum
  // id de lead na URL, porque trocá-lo abriria o cadastro de outra empresa.
  const lead = cadastroAberto(db, ctx);

  if (!lead) {
    return (
      <MolduraCadastro identidade={<IdentidadeNoCadastro />}>
        <div className="space-y-6">
          <CabecalhoTarefa
            titulo="Nenhum cadastro em aberto"
            apoio="A sua empresa não tem um cadastro em preenchimento agora."
          />
          <Aviso tom="informacao">
            Se você já enviou o cadastro, ele está em análise e você recebe o retorno por e-mail. Se
            precisa abrir um novo, fale com a nossa equipe pelo contato do site.
          </Aviso>
          <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
            Ir para a Central
          </Link>
        </div>
      </MolduraCadastro>
    );
  }

  const visao = visaoDosDocumentos(db, ctx);
  // Anexar arquivo é `documento.enviar` (área CENTRAL), que técnico, consulta e
  // representante legal não têm. `enviarDocumento` já recusa e audita; aqui a
  // tela deixa de prometer o que o servidor nega (D-278).
  const podeEnviarDocumento = pode(ctx, 'documento.enviar');
  const conclusoes = conclusoesDoLead(lead, {
    documentos: visao.obrigatoriosFaltando === 0,
  });
  const passos = trilha('documentos', conclusoes);
  const proximo = proximoPassoComTela('documentos');
  const aviso = avisoDaUrl(searchParams?.aviso);

  return (
    <MolduraCadastro passos={passos} identidade={<IdentidadeNoCadastro />}>
      <div className="space-y-7">
        <CabecalhoTarefa
          titulo="Documentos"
          apoio={
            visao.cadastroEnviado
              ? 'Estes são os documentos do cadastro em análise. Você pode enviar uma versão nova a qualquer momento.'
              : 'Anexe os documentos da empresa. Cada arquivo guarda histórico de versões, e a equipe Flex analisa depois do envio do cadastro.'
          }
        />

        {aviso ? (
          <Aviso tom="erro" urgente>
            {aviso}
          </Aviso>
        ) : null}

        {visao.cadastroEnviado ? (
          <Aviso tom="informacao" titulo="Cadastro enviado para análise">
            Situação atual: {rotuloPublico(lead.status)}
            {visao.protocolo ? ` · protocolo ${visao.protocolo}` : ''}. Se a equipe pedir um
            documento novo, o pedido aparece nesta lista.
          </Aviso>
        ) : null}

        {visao.exigindoAcao > 0 ? (
          <Aviso tom="alerta" titulo="Documento aguardando você">
            {visao.exigindoAcao === 1
              ? 'Um documento foi recusado ou precisa de nova cópia. O motivo está na linha dele.'
              : `${visao.exigindoAcao} documentos foram recusados ou precisam de nova cópia. O motivo está na linha de cada um.`}
          </Aviso>
        ) : null}

        {/* O resumo é uma frase, não um painel de números: em seis tipos, o que
            a pessoa precisa saber é se ainda falta algo obrigatório. */}
        <p className="text-[0.8125rem] leading-relaxed text-ink-soft">
          {visao.obrigatoriosFaltando === 0
            ? 'Os documentos obrigatórios estão anexados. Os demais podem ser enviados se a equipe pedir.'
            : visao.obrigatoriosFaltando === 1
              ? 'Falta um documento obrigatório para o cadastro poder ser enviado.'
              : `Faltam ${visao.obrigatoriosFaltando} documentos obrigatórios para o cadastro poder ser enviado.`}
          {visao.enviados > 0
            ? ` ${visao.enviados === 1 ? 'Um arquivo já foi' : `${visao.enviados} arquivos já foram`} recebido${visao.enviados === 1 ? '' : 's'}.`
            : ''}
        </p>

        {podeEnviarDocumento ? null : (
          <Aviso tom="informacao" titulo="Você não pode anexar documento">
            O seu perfil vê os documentos do cadastro, mas não pode enviar arquivo. Quem anexa é o
            administrador ou o financeiro da sua empresa.
          </Aviso>
        )}

        <ListaDocumentos
          acao={enviarDocumentoDoCadastro}
          tokenCsrf={tokenCsrfDaPagina('CENTRAL', ctx.sessaoId)}
          grupos={visao.grupos}
          rotaArquivo={ROTA_ARQUIVO}
          podeEnviar={podeEnviarDocumento}
        />

        <nav className="flex flex-wrap items-center gap-3" aria-label="Navegação entre os passos">
          <Link
            href={ROTA_EMPRESA}
            className={classesBotao({ variante: 'fantasma', tamanho: 'md' })}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Dados da empresa
          </Link>
          {proximo ? (
            <Link
              href={proximo.rota}
              className={classesBotao({ variante: 'primario', tamanho: 'md' })}
            >
              {proximo.rotulo}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : null}
        </nav>
      </div>
    </MolduraCadastro>
  );
}
