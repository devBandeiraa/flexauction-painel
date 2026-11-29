import type { Metadata } from 'next';
import { SuporteAbas } from '@/components/painel/SuporteAbas';
import { SuporteComunicados } from '@/components/painel/SuporteComunicados';
import { comunicadosDoPainel, ROTA_COMUNICADOS } from '@/lib/suporte/conteudo';
import { abrirTelaDaFila } from '../moldura';
import { gravarComunicado, publicarComunicado } from '../acoes-conteudo';

export const metadata: Metadata = {
  title: 'Comunicados · Painel',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Comunicados de manutenção, indisponibilidade e atualização (seção 6.8;
 * tarefa 6.14).
 *
 * Mesma moldura e mesma permissão de leitura da fila (`suporte.ler`): é a mesma
 * equipe, no mesmo assunto. A recusa tem texto próprio, para quem não tem a
 * permissão pedir acesso à coisa certa.
 */
export default function ComunicadosDoSuportePage() {
  const { db, ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDaFila(ROTA_COMUNICADOS, {
    titulo: 'Você não acessa os comunicados',
    texto:
      'O seu perfil não inclui a permissão de ver o suporte dos clientes. Os comunicados são o que a Central mostra a cada empresa sobre manutenção, indisponibilidade e versão nova, então eles ficam com o time de suporte e com o administrador master.',
  });
  if (semPermissao) return semPermissao;

  const dados = comunicadosDoPainel(db, ctx);

  return moldura(
    <div className="mx-auto w-full max-w-[90rem] space-y-6">
      <SuporteAbas atual={ROTA_COMUNICADOS} />

      <div className="space-y-1">
        <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
          Comunicados
        </h1>
        <p className="max-w-prose text-sm leading-relaxed text-muted">
          O que a Central mostra às empresas sobre janela de manutenção, indisponibilidade e versão
          nova. O comunicado nasce rascunho; publicar é um segundo ato, e ele some da Central no
          instante em que você o recolhe ou a vigência termina.
        </p>
        <p className="text-xs tabular-nums text-muted">
          {dados.itens.length === 0
            ? 'Nenhum comunicado cadastrado'
            : `${dados.ativos} ${dados.ativos === 1 ? 'ativo' : 'ativos'} · ${
                dados.rascunhos
              } ${dados.rascunhos === 1 ? 'rascunho' : 'rascunhos'} · ${dados.itens.length} no total`}
        </p>
      </div>

      <SuporteComunicados
        dados={dados}
        acaoGravar={gravarComunicado}
        acaoPublicar={publicarComunicado}
        tokenCsrf={tokenCsrf}
      />
    </div>,
  );
}
