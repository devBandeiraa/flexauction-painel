import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { IdentidadeNoCadastro } from '@/components/central/IdentidadeNoCadastro';
import { RevisaoCadastro } from '@/components/cadastro/RevisaoCadastro';
import { FormularioEnvio } from '@/components/cadastro/FormularioEnvio';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { banco } from '@/lib/db/driver';
import { SemAcessoAoCadastro } from '@/components/cadastro/SemAcessoAoCadastro';
import { podeEditarCadastro, podeLerCadastro } from '@/lib/cadastro/guardas';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { visaoDaRevisao, visaoDoAcompanhamento } from '@/lib/cadastro/visao-revisao';
import { conclusoesDoLead, ROTA_QUESTIONARIO, ROTA_REVISAO, trilha } from '@/lib/cadastro/passos';
import { visaoDosDocumentos } from '@/lib/cadastro/visao-documentos';
import { questionarioDoCadastroCompleto } from '@/lib/cadastro/visao-questionario';
import { ROTA_ACOMPANHAMENTO } from '@/lib/cadastro/envio';
import { rotuloPublico } from '@/lib/dominio/lead-status';
import { enviarCadastroParaAnalise } from './acoes';

export const metadata: Metadata = {
  title: 'Revisão e envio do cadastro',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Último passo do cadastro: conferir tudo e enviar para análise (seção 4.6).
 *
 * A organização vem da sessão, como em todos os passos: nenhum id de lead na
 * URL e nenhum parâmetro de consulta aceito aqui.
 *
 * A página continua acessível depois do envio, em leitura: é por ela que a
 * pessoa confere o que foi enviado, e o acompanhamento linka para cá. O que sai
 * nesse caso é o botão de enviar e os links de "corrigir" — o cadastro enviado
 * não volta a ser editável pelo interessado.
 */
export default function PassoRevisaoPage() {
  const { ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_REVISAO);
  // A biblioteca recusa a leitura sem `cadastro.ler` (D-278); aqui a recusa
  // vira texto, porque a pessoa está autenticada — só não tem esta permissão.
  if (!podeLerCadastro(ctx)) return <SemAcessoAoCadastro papel={ctx.papel} />;
  const db = banco();

  const visao = visaoDaRevisao(db, ctx);

  if (!visao) {
    // Cadastro já decidido (ganho, perdido ou arquivado) sai de "aberto" e cai
    // aqui. Em vez de adivinhar a situação numa mensagem genérica — a primeira
    // versão desta tela dizia "está em análise" para quem já tinha sido
    // aprovado —, a pessoa vai para o acompanhamento, que lê o status real.
    if (visaoDoAcompanhamento(db, ctx)) redirect(ROTA_ACOMPANHAMENTO);

    return (
      <MolduraCadastro identidade={<IdentidadeNoCadastro />}>
        <div className="space-y-6">
          <CabecalhoTarefa
            titulo="Nenhum cadastro em aberto"
            apoio="A sua empresa não tem um cadastro em preenchimento agora."
          />
          <Aviso tom="informacao">
            Se você precisa abrir um cadastro, fale com a nossa equipe pelo contato do site.
          </Aviso>
          <Link href="/central" className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}>
            Ir para a Central
          </Link>
        </div>
      </MolduraCadastro>
    );
  }

  const passos = trilha('envio', {
    ...conclusoesDoLead(visao.lead, {
      documentos: visaoDosDocumentos(db, ctx).obrigatoriosFaltando === 0,
      questionario: questionarioDoCadastroCompleto(db, ctx),
    }),
  });

  return (
    <MolduraCadastro passos={passos} identidade={<IdentidadeNoCadastro />}>
      <div className="space-y-7">
        <CabecalhoTarefa
          titulo={visao.cadastroEnviado ? 'O que você enviou' : 'Revisão e envio'}
          apoio={
            visao.cadastroEnviado
              ? 'Estes são os dados que a nossa equipe recebeu. Eles ficam em leitura enquanto a análise corre.'
              : visao.podeCorrigir
                ? 'Confira os dados antes de enviar. Qualquer bloco pode ser corrigido pelo link ao lado do título — o que você já preencheu continua salvo.'
                : 'Este é o cadastro que a sua empresa está preenchendo. O seu perfil confere os dados; quem corrige e envia é o administrador da sua empresa.'
          }
        />

        {visao.cadastroEnviado ? (
          <Aviso tom="informacao" titulo="Cadastro enviado para análise">
            Situação atual: {rotuloPublico(visao.lead.status)}.{' '}
            <Link href={ROTA_ACOMPANHAMENTO}>Ver o protocolo e o andamento</Link>.
          </Aviso>
        ) : visao.pendencias.length > 0 ? (
          <Aviso
            tom="alerta"
            titulo={
              visao.pendencias.length === 1
                ? 'Falta uma coisa antes de enviar'
                : `Faltam ${visao.pendencias.length} coisas antes de enviar`
            }
          >
            <ul className="space-y-1">
              {visao.pendencias.map((pendencia) => (
                <li key={pendencia.chave}>
                  {pendencia.descricao}{' '}
                  {/* Quem não corrige não recebe o link: ele levaria a um passo
                      que recusa a gravação. */}
                  {visao.podeCorrigir ? (
                    <Link href={pendencia.rota}>Corrigir este passo</Link>
                  ) : null}
                </li>
              ))}
            </ul>
          </Aviso>
        ) : (
          <Aviso tom="sucesso" titulo="Tudo pronto para enviar">
            Nenhuma pendência no cadastro. Depois do envio os dados ficam em leitura.
          </Aviso>
        )}

        <RevisaoCadastro visao={visao} />

        {visao.cadastroEnviado ? (
          <nav className="flex flex-wrap items-center gap-3" aria-label="Navegação do cadastro">
            <Link
              href={ROTA_ACOMPANHAMENTO}
              className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
            >
              Ver o andamento
            </Link>
          </nav>
        ) : (
          <div className="space-y-5 border-t border-line pt-6">
            {podeEditarCadastro(ctx) ? (
              <FormularioEnvio
                acao={enviarCadastroParaAnalise}
                tokenCsrf={tokenCsrfDaPagina('CENTRAL', ctx.sessaoId)}
                podeEnviar={visao.podeEnviar}
              />
            ) : (
              <Aviso tom="informacao" titulo="Você não pode enviar o cadastro">
                O seu perfil vê o cadastro, mas quem envia para análise é o administrador da sua
                empresa.
              </Aviso>
            )}
            <nav aria-label="Navegação entre os passos">
              <Link
                href={ROTA_QUESTIONARIO}
                className={classesBotao({ variante: 'fantasma', tamanho: 'md' })}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Questionário
              </Link>
            </nav>
          </div>
        )}
      </div>
    </MolduraCadastro>
  );
}
