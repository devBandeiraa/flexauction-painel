import type { Metadata } from 'next';
import type * as React from 'react';
import { TrilhaAuditoria } from '@/components/painel/TrilhaAuditoria';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { PAGINA_APOIO, PAGINA_CABECALHO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import {
  PERMISSAO_AUDITORIA,
  ROTA_AUDITORIA,
  filtroDaAuditoria,
  trilhaDeAuditoria,
} from '@/lib/auditoria/consulta';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { banco } from '@/lib/db/driver';
import { cn } from '@/lib/utils';
import { sairDoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Auditoria · Painel',
  // Trilha com autor, IP e par de valores de toda a base: não entra em índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

type Params = { searchParams?: Record<string, string | string[] | undefined> };

/**
 * A trilha de auditoria consultável (seção 6.10; tarefa 7.5).
 *
 * A página não monta consulta nenhuma: pede a leitura com guarda e recorte por
 * dentro (D-250, D-252) e desenha. A recusa de quem não tem `auditoria.ler`
 * aparece como texto, porque a pessoa está autenticada — quem nega de verdade é
 * `trilhaDeAuditoria`, no servidor.
 */
export default function AuditoriaPage({ searchParams }: Params) {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', ROTA_AUDITORIA);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const nomeDoPapel = papel?.nome ?? ctx.papel;

  const moldura = (conteudo: React.ReactNode) => (
    <MolduraPainel
      usuario={{ nome: usuario?.nome ?? '—', papel: nomeDoPapel }}
      navegacao={navegacaoDoPainel(ctx, ROTA_AUDITORIA)}
      acaoSair={sairDoPainel}
      tokenCsrf={tokenCsrfDaPagina('PAINEL', sessao.id)}
    >
      {conteudo}
    </MolduraPainel>
  );

  if (!pode(ctx, PERMISSAO_AUDITORIA)) {
    return moldura(
      <Aviso tom="informacao" titulo="Você não acessa a trilha de auditoria">
        O seu perfil ({nomeDoPapel}) não inclui a permissão de ler a auditoria. A trilha mostra
        quem fez o quê em toda a base, com autor, endereço de origem e o par de valores de cada
        alteração, então ela fica com o administrador master. Para pedir acesso, fale com um deles.
      </Aviso>,
    );
  }

  const filtro = filtroDaAuditoria(searchParams ?? {});
  const pagina = trilhaDeAuditoria(db, ctx, filtro);

  return moldura(
    <div className="flex flex-col gap-5">
      <div className={PAGINA_CABECALHO}>
        <div className="min-w-0">
          <h1 className={TIPO.h1}>Auditoria</h1>
          <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
            Tudo o que o sistema registrou: login, criação, edição e exclusão, alteração de preço,
            contrato, pagamento, permissão e infraestrutura. Cada linha traz o autor, o instante, a
            origem e o par de valores. A trilha nunca é alterada nem apagada — uma correção entra
            como evento novo.
          </p>
          <p className={cn('mt-2 tabular-nums', TIPO.legenda)}>
            {pagina.total === 0
              ? 'Nenhum evento neste recorte'
              : `${pagina.totalTruncado ? 'Mais de ' : ''}${pagina.total} ${
                  pagina.total === 1 ? 'evento' : 'eventos'
                } neste recorte`}
          </p>
        </div>
      </div>

      <TrilhaAuditoria pagina={pagina} filtro={filtro} caminho={ROTA_AUDITORIA} />
    </div>,
  );
}
