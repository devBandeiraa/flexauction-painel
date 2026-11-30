import type { Metadata } from 'next';
import type * as React from 'react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { CaixaDeNotificacoes } from '@/components/notificacoes/CaixaDeNotificacoes';
import { PreferenciasDeNotificacao } from '@/components/notificacoes/PreferenciasDeNotificacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { whatsappAtivo } from '@/lib/integracoes/whatsapp/index';
import {
  filtroDasNotificacoes,
  minhasNotificacoes,
  ROTA_NOTIFICACOES_PAINEL,
  SemCaixaDeEntradaError,
} from '@/lib/notificacoes/notificacoes';
import { preferenciasDaSessao } from '@/lib/notificacoes/preferencias';
import { sairDoPainel } from '../acoes';
import {
  marcarNotificacaoDoPainel,
  marcarTodasDoPainel,
  salvarPreferenciasDoPainel,
} from './acoes';

export const metadata: Metadata = {
  title: 'Notificações · Painel',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

type Params = { searchParams?: Record<string, string | string[] | undefined> };

/**
 * A caixa de notificações de quem trabalha no Painel (seção 6.10; tarefa 7.7).
 *
 * A página não monta consulta nenhuma: pede a leitura com guarda e recorte por
 * dentro (D-250, D-252). Aqui o recorte é destinatário mais `organization_id IS
 * NULL` — aviso interno da Flex não é de cliente nenhum, e a equipe não recebe
 * notificação dentro do recorte de uma empresa.
 *
 * Sem item de navegação: a entrada desta tela é o sino do cabeçalho, que já
 * aparece em todas as telas e carrega a contagem. Um item a mais na barra
 * repetiria o mesmo caminho e tiraria largura da navegação de trabalho.
 */
export default function NotificacoesDoPainelPage({ searchParams }: Params) {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', ROTA_NOTIFICACOES_PAINEL);
  const db = banco();
  const tokenCsrf = tokenCsrfDaPagina('PAINEL', sessao.id);

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const nomeDoPapel = papel?.nome ?? ctx.papel;

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraPainel
      usuario={{ nome: usuario?.nome ?? '—', papel: nomeDoPapel }}
      navegacao={navegacaoDoPainel(ctx, ROTA_NOTIFICACOES_PAINEL)}
      acaoSair={sairDoPainel}
      tokenCsrf={tokenCsrf}
      caminhoAtual={ROTA_NOTIFICACOES_PAINEL}
    >
      {conteudo}
    </MolduraPainel>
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
      <Aviso tom="informacao" titulo="Este acesso ainda não recebe avisos">
        A sua sessão não tem vínculo ativo, e os avisos da plataforma são endereçados a uma pessoa
        com papel definido. Fale com o administrador master para reativar o seu vínculo.
      </Aviso>,
    );
  }

  return moldura(
    <div className="mx-auto w-full max-w-[64rem] space-y-8">
      <section className="space-y-4" aria-labelledby="notificacoes-titulo">
        <div className="space-y-1">
          <h1
            id="notificacoes-titulo"
            className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl"
          >
            Notificações
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            Os avisos internos endereçados a você, do mais recente ao mais antigo: cadastro novo,
            aceite de contrato, falha de cobrança, chamado e pedido de infraestrutura. Cada linha
            mostra também se o aviso saiu por e-mail e o que aconteceu no envio.
          </p>
        </div>

        <CaixaDeNotificacoes
          pagina={pagina}
          filtro={filtro}
          caminho={ROTA_NOTIFICACOES_PAINEL}
          acaoMarcar={marcarNotificacaoDoPainel}
          acaoMarcarTodas={marcarTodasDoPainel}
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
          acao={salvarPreferenciasDoPainel}
          tokenCsrf={tokenCsrf}
        />
      </section>
    </div>,
  );
}
