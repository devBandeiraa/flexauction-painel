import type { Metadata } from 'next';
import type * as React from 'react';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { CaixaDeNotificacoes } from '@/components/notificacoes/CaixaDeNotificacoes';
import { PreferenciasDeNotificacao } from '@/components/notificacoes/PreferenciasDeNotificacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { banco } from '@/lib/db/driver';
import { whatsappAtivo } from '@/lib/integracoes/whatsapp/index';
import {
  filtroDasNotificacoes,
  minhasNotificacoes,
  ROTA_NOTIFICACOES_CENTRAL,
  SemCaixaDeEntradaError,
} from '@/lib/notificacoes/notificacoes';
import { preferenciasDaSessao } from '@/lib/notificacoes/preferencias';
import { sairDaCentral } from '../acoes';
import {
  marcarNotificacaoDaCentral,
  marcarTodasDaCentral,
  salvarPreferenciasDaCentral,
} from './acoes';

export const metadata: Metadata = {
  title: 'Notificações',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

type Params = { searchParams?: Record<string, string | string[] | undefined> };

/**
 * A caixa de notificações do cliente (seção 6.10; tarefa 7.7).
 *
 * A página não monta consulta nenhuma: pede a leitura com guarda e recorte por
 * dentro (D-250, D-252) e desenha. O recorte aqui é duplo — destinatário e
 * empresa —, e quem o aplica é `recorteDaCaixa`, no servidor.
 *
 * Caixa e preferências na mesma tela, uma abaixo da outra: a pergunta "por que
 * recebi isto?" e a resposta "o que eu quero receber" são a mesma visita. Duas
 * rotas obrigariam a pessoa a procurar a segunda.
 */
export default function NotificacoesDaCentralPage({ searchParams }: Params) {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_NOTIFICACOES_CENTRAL);
  const db = banco();
  const identidade = identidadeDaCentral(db, ctx);
  const tokenCsrf = tokenCsrfDaPagina('CENTRAL', sessao.id);

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, ROTA_NOTIFICACOES_CENTRAL)}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrf}
      caminhoAtual={ROTA_NOTIFICACOES_CENTRAL}
    >
      {conteudo}
    </MolduraCentral>
  );

  const filtro = filtroDasNotificacoes(searchParams ?? {});

  let pagina;
  let preferencias;
  try {
    pagina = minhasNotificacoes(db, ctx, filtro);
    preferencias = preferenciasDaSessao(db, ctx, whatsappAtivo());
  } catch (erro) {
    if (!(erro instanceof SemCaixaDeEntradaError)) throw erro;
    return moldura(
      <Aviso tom="informacao" titulo="Esta conta ainda não recebe avisos">
        O seu acesso não tem um vínculo ativo com a empresa, e os avisos da plataforma são
        endereçados a uma pessoa dentro de uma empresa. Fale com o administrador da conta para
        reativar o seu vínculo.
      </Aviso>,
    );
  }

  return moldura(
    <div className="space-y-8">
      <section className="space-y-4" aria-labelledby="notificacoes-titulo">
        <div className="space-y-1">
          <h1
            id="notificacoes-titulo"
            className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl"
          >
            Notificações
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            Os avisos da sua conta, do mais recente ao mais antigo: contrato perto do fim da
            vigência e documento vencido ou a vencer. Cada linha mostra também se o aviso saiu por
            e-mail e o que aconteceu no envio.
          </p>
        </div>

        <CaixaDeNotificacoes
          pagina={pagina}
          filtro={filtro}
          caminho={ROTA_NOTIFICACOES_CENTRAL}
          acaoMarcar={marcarNotificacaoDaCentral}
          acaoMarcarTodas={marcarTodasDaCentral}
          tokenCsrf={tokenCsrf}
        />
      </section>

      <section className="space-y-4" aria-labelledby="preferencias-titulo">
        <h2
          id="preferencias-titulo"
          className="font-display text-lg font-semibold tracking-[-0.02em] text-navy"
        >
          O que você recebe
        </h2>
        <PreferenciasDeNotificacao
          painel={preferencias}
          acao={salvarPreferenciasDaCentral}
          tokenCsrf={tokenCsrf}
        />
      </section>
    </div>,
  );
}
