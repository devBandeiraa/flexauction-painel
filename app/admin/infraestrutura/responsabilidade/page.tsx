import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { InfraResponsabilidade } from '@/components/painel/InfraResponsabilidade';
import { InfraResponsabilidadeFormulario } from '@/components/painel/InfraResponsabilidadeFormulario';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { banco } from '@/lib/db/driver';
import { ROTA_INVENTARIO } from '@/lib/infraestrutura/inventario';
import {
  PERMISSAO_EDICAO_RESPONSABILIDADE,
  PERMISSAO_LEITURA_RESPONSABILIDADE,
  ROTA_RESPONSABILIDADE,
  empresasComInfraestrutura,
  responsabilidadeDaEmpresa,
} from '@/lib/infraestrutura/responsabilidade';
import { sairDoPainel } from '../../acoes';
import { gravarResponsabilidadeFinanceira } from '../acoes';

export const metadata: Metadata = {
  title: 'Responsabilidade financeira · Painel',
  // Carteira de clientes e valores contratados: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_RESPONSABILIDADE;

function um(valor: string | string[] | undefined): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

/**
 * Responsabilidade financeira da infraestrutura (tarefa 6.2, seções 5.6 e 6.7).
 *
 * A empresa vem de `?empresa=`; sem ela, abre a primeira da lista. Id que não
 * está entre as empresas com configuração **não** vira consulta: a tela avisa e
 * cai na primeira. Deixar passar transformaria o parâmetro em sonda de
 * existência de empresa — o mesmo cuidado da tela de política de inadimplência.
 */
export default function ResponsabilidadePage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', CAMINHO);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, ROTA_INVENTARIO),
    acaoSair: sairDoPainel,
    tokenCsrf: tokenCsrfDaPagina('PAINEL', sessao.id),
  };

  // Mesmo tratamento das outras telas do Painel: a pessoa está autenticada, só
  // não tem esta permissão — então a tela diz o que falta.
  if (!pode(ctx, PERMISSAO_LEITURA_RESPONSABILIDADE)) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não acessa a infraestrutura dos clientes">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver a infraestrutura
          contratada. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const empresas = empresasComInfraestrutura(db, ctx);
  const pedida = um(searchParams?.empresa).trim();
  const escolhida = empresas.find((e) => e.id === pedida) ?? null;
  const pedidaInvalida = pedida !== '' && escolhida === null;
  const empresa = escolhida?.id ?? empresas[0]?.id ?? '';

  const configuracao = empresa === '' ? null : responsabilidadeDaEmpresa(db, ctx, empresa);
  const podeEditar = pode(ctx, PERMISSAO_EDICAO_RESPONSABILIDADE);

  return (
    <MolduraPainel {...moldura}>
      <div className="mx-auto w-full max-w-5xl space-y-5">
        <div className="space-y-2">
          <Link
            href={ROTA_INVENTARIO}
            className="inline-flex items-center gap-1 text-[0.8125rem] font-medium text-ink-soft underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Infraestrutura
          </Link>
          <div className="space-y-1">
            <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
              Responsabilidade financeira
            </h1>
            <p className="max-w-prose text-sm leading-relaxed text-muted">
              De quem é a conta da nuvem de cada cliente. Quando ela é do provedor, a Central
              apresenta a infraestrutura como operada pela Flex e não mostra valor nenhum nosso;
              quando é da Flex, cada item contratado aparece com o seu valor.
            </p>
          </div>
        </div>

        {pedidaInvalida ? (
          <Aviso tom="alerta" titulo="A empresa do link não tem configuração de infraestrutura">
            Ela pode ter tido a configuração encerrada, ou nunca ter tido uma. Abaixo está a primeira
            empresa da lista; escolha outra no seletor.
          </Aviso>
        ) : null}

        <InfraResponsabilidade
          configuracao={configuracao}
          empresas={empresas}
          empresa={empresa}
          caminho={CAMINHO}
          formulario={
            podeEditar && configuracao ? (
              <InfraResponsabilidadeFormulario
                key={configuracao.organizationId}
                empresa={configuracao.organizationId}
                modelo={configuracao.modelo}
                itens={configuracao.itens}
                acao={gravarResponsabilidadeFinanceira}
                tokenCsrf={moldura.tokenCsrf}
              />
            ) : undefined
          }
        />
      </div>
    </MolduraPainel>
  );
}
