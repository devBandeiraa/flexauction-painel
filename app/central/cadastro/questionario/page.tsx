import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { IdentidadeNoCadastro } from '@/components/central/IdentidadeNoCadastro';
import { FormularioQuestionario } from '@/components/cadastro/FormularioQuestionario';
import { RespostasEmLeitura } from '@/components/cadastro/DadosEmLeitura';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { banco } from '@/lib/db/driver';
import { SemAcessoAoCadastro } from '@/components/cadastro/SemAcessoAoCadastro';
import { podeEditarCadastro, podeLerCadastro } from '@/lib/cadastro/guardas';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { cadastroAberto } from '@/lib/cadastro/dados-empresa';
import {
  conclusoesDoLead,
  proximoPassoComTela,
  ROTA_DOCUMENTOS,
  ROTA_QUESTIONARIO,
  trilha,
} from '@/lib/cadastro/passos';
import { visaoDoQuestionario } from '@/lib/cadastro/visao-questionario';
import { visaoDosDocumentos } from '@/lib/cadastro/visao-documentos';
import { rotuloPublico } from '@/lib/dominio/lead-status';
import { salvarBlocoDoQuestionario } from './acoes';

export const metadata: Metadata = {
  title: 'Questionário de dimensionamento',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}

export default function PassoQuestionarioPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const { ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_QUESTIONARIO);
  // A biblioteca recusa a leitura sem `cadastro.ler` (D-278); aqui a recusa
  // vira texto, porque a pessoa está autenticada — só não tem esta permissão.
  if (!podeLerCadastro(ctx)) return <SemAcessoAoCadastro papel={ctx.papel} />;
  const db = banco();

  // O cadastro vem da organização da sessão, como nos outros passos: nenhum id
  // de lead na URL. O único parâmetro aceito é a parte do questionário, e ele
  // é conferido contra a lista fechada de blocos.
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

  const visao = visaoDoQuestionario(db, ctx, primeiro(searchParams?.bloco));
  if (!visao) {
    // `cadastroAberto` devolveu lead e a visão não: só acontece se o cadastro
    // sumiu entre as duas leituras. Mandar para a porta do cadastro é mais
    // honesto que desenhar formulário sem destino.
    return (
      <MolduraCadastro identidade={<IdentidadeNoCadastro />}>
        <div className="space-y-6">
          <CabecalhoTarefa
            titulo="Não foi possível abrir o questionário"
            apoio="Recarregue a página para continuar de onde você parou."
          />
          <Link
            href="/central/cadastro"
            className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}
          >
            Voltar ao cadastro
          </Link>
        </div>
      </MolduraCadastro>
    );
  }

  const conclusoes = conclusoesDoLead(lead, {
    documentos: visaoDosDocumentos(db, ctx).obrigatoriosFaltando === 0,
    questionario: visao.completo,
  });
  const passos = trilha('questionario', conclusoes);
  const proximo = proximoPassoComTela('questionario');

  return (
    <MolduraCadastro passos={passos} identidade={<IdentidadeNoCadastro />}>
      <div className="space-y-7">
        <CabecalhoTarefa
          titulo="Questionário de dimensionamento"
          apoio="Estas respostas servem para a nossa equipe recomendar uma configuração do tamanho da sua operação. Estimativa serve, e “não sei informar” é resposta válida em qualquer pergunta."
        />

        {visao.cadastroEnviado ? (
          <Aviso tom="informacao" titulo="Cadastro enviado para análise">
            Situação atual: {rotuloPublico(lead.status)}. As respostas ficam em leitura; para
            corrigir alguma, fale com a nossa equipe.
          </Aviso>
        ) : null}

        {podeEditarCadastro(ctx) ? (
          <FormularioQuestionario
            // A chave remonta o formulário a cada parte: os campos são
            // controlados e nascem do que está gravado naquela parte.
            key={visao.bloco.chave}
            acao={salvarBlocoDoQuestionario}
            tokenCsrf={tokenCsrfDaPagina('CENTRAL', ctx.sessaoId)}
            visao={visao}
            rota={ROTA_QUESTIONARIO}
          />
        ) : (
          <div className="space-y-7">
            <Aviso tom="informacao" titulo="Você não pode alterar o cadastro">
              O seu perfil vê as respostas do questionário, mas não pode salvar alteração. Quem
              edita o cadastro é o administrador da sua empresa.
            </Aviso>
            {/* As quatro partes de uma vez: sem formulário não há controle para
                trocar de parte, e uma parte por vez viraria beco sem saída. */}
            <RespostasEmLeitura blocos={visao.blocos} />
          </div>
        )}

        <nav className="flex flex-wrap items-center gap-3" aria-label="Navegação entre os passos">
          <Link
            href={ROTA_DOCUMENTOS}
            className={classesBotao({ variante: 'fantasma', tamanho: 'md' })}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Documentos
          </Link>
          {proximo ? (
            <Link
              href={proximo.rota}
              className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
            >
              {proximo.rotulo}
            </Link>
          ) : null}
        </nav>
      </div>
    </MolduraCadastro>
  );
}
