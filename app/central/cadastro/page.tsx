import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MolduraCadastro } from '@/components/cadastro/MolduraCadastro';
import { IdentidadeNoCadastro } from '@/components/central/IdentidadeNoCadastro';
import { Acompanhamento } from '@/components/cadastro/Acompanhamento';
import { PedidosComplementacao } from '@/components/cadastro/PedidosComplementacao';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { banco } from '@/lib/db/driver';
import { SemAcessoAoCadastro } from '@/components/cadastro/SemAcessoAoCadastro';
import { podeLerCadastro } from '@/lib/cadastro/guardas';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { cadastroAberto } from '@/lib/cadastro/dados-empresa';
import { visaoDosDocumentos } from '@/lib/cadastro/visao-documentos';
import { questionarioDoCadastroCompleto } from '@/lib/cadastro/visao-questionario';
import { visaoDoAcompanhamento } from '@/lib/cadastro/visao-revisao';
import { complementacoesDaCentral } from '@/lib/cadastro/complementacao';
import { CAMPO_MENSAGEM, CAMPO_PENDENCIA } from '@/lib/cadastro/fluxo-complementacao';
import {
  conclusoesDoLead,
  passoAtual,
  PASSOS,
  ROTA_DOCUMENTOS,
  ROTA_EMPRESA,
  ROTA_QUESTIONARIO,
  ROTA_REVISAO,
} from '@/lib/cadastro/passos';
import { responderPedido } from './acoes';

export const metadata: Metadata = {
  title: 'Cadastro',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Porta do cadastro, e tela de acompanhamento depois do envio (seção 4.6).
 *
 * Dois comportamentos no mesmo endereço, e de propósito: este é o endereço que
 * o e-mail de confirmação e a Central apontam, e ele responde a "em que pé está
 * meu cadastro?" — que antes do envio significa "me leve ao passo que falta" e,
 * depois, "me mostre o protocolo e a situação".
 *
 * Enquanto é rascunho, redireciona para o passo atual. A partir do envio,
 * desenha o acompanhamento: a mesma tela que confirma o envio no instante em
 * que ele acontece e que a pessoa volta a abrir na semana seguinte.
 *
 * O acompanhamento lê o cadastro **mais recente**, não o aberto: "aprovado",
 * "não aprovado" e "arquivado" são status que a especificação manda mostrar ao
 * interessado, e os três ficam fora de `cadastroAberto`.
 */
export default function CadastroCentralPage() {
  const { ctx } = exigirSessaoDaPagina('CENTRAL', '/central/cadastro');
  // A biblioteca recusa a leitura sem `cadastro.ler` (D-278); aqui a recusa
  // vira texto, porque a pessoa está autenticada — só não tem esta permissão.
  if (!podeLerCadastro(ctx)) return <SemAcessoAoCadastro papel={ctx.papel} />;
  const db = banco();

  const lead = cadastroAberto(db, ctx);

  // Sem cadastro aberto há dois casos distintos: o cadastro foi decidido (e o
  // acompanhamento mostra a decisão) ou a organização nunca abriu um.
  if (!lead || lead.status !== 'RASCUNHO') {
    const visao = visaoDoAcompanhamento(db, ctx);

    if (!visao) {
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

    // Os pedidos de complementação (seção 4.6, último item) são montados aqui e
    // entregues prontos ao acompanhamento: a lista é `'use client'` por causa
    // do formulário de resposta, e a página é quem tem banco, sessão e token.
    const pedidos = complementacoesDaCentral(db, ctx);

    return (
      <MolduraCadastro identidade={<IdentidadeNoCadastro />}>
        <Acompanhamento
          visao={visao}
          rotas={{
            revisao: ROTA_REVISAO,
            documentos: ROTA_DOCUMENTOS,
            questionario: ROTA_QUESTIONARIO,
          }}
          temPedidoAberto={pedidos.some((pedido) => pedido.aguardaVoce)}
          pedidos={
            pedidos.length > 0 ? (
              <PedidosComplementacao
                pedidos={pedidos}
                acao={responderPedido}
                tokenCsrf={tokenCsrfDaPagina('CENTRAL', ctx.sessaoId)}
                campos={{ pendencia: CAMPO_PENDENCIA, mensagem: CAMPO_MENSAGEM }}
              />
            ) : null
          }
        />
      </MolduraCadastro>
    );
  }

  // A conclusão dos documentos e a do questionário vêm das visões deles, porque
  // são consulta ao banco e `passos.ts` é propositalmente sem banco.
  const conclusoes = conclusoesDoLead(lead, {
    documentos: visaoDosDocumentos(db, ctx).obrigatoriosFaltando === 0,
    questionario: questionarioDoCadastroCompleto(db, ctx),
  });

  const atual = passoAtual(conclusoes);
  redirect(PASSOS.find((passo) => passo.chave === atual)?.rota ?? ROTA_EMPRESA);
}
