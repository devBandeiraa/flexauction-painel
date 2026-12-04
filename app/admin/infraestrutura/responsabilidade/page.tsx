import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { InfraResponsabilidade } from '@/components/painel/InfraResponsabilidade';
import { InfraResponsabilidadeFormulario } from '@/components/painel/InfraResponsabilidadeFormulario';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { PAGINA_APOIO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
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
    // Último passo da trilha: o mesmo texto do título da página.
    trilha: 'Responsabilidade financeira',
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
      {/* Coluna de leitura alinhada à esquerda, como a política de
          inadimplência: em largura inteira o seletor e as seções ficavam
          soltos em 1440. */}
      <div className="flex max-w-4xl flex-col gap-5">
        {/* Voltar ao lado do título, como na ficha do cliente. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <Link
            href={ROTA_INVENTARIO}
            className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Infraestrutura
          </Link>
          <div className="min-w-0 flex-1 basis-[240px]">
            <h1 className={TIPO.h1}>
              Responsabilidade financeira
            </h1>
            <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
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
