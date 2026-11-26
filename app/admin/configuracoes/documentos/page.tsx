import type { Metadata } from 'next';
import { CatalogoDocumentos } from '@/components/painel/CatalogoDocumentos';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { banco } from '@/lib/db/driver';
import { PERMISSAO_CATALOGO } from '@/lib/documentos/catalogo';
import { visaoDoCatalogo } from '@/lib/documentos/visao-catalogo';
import { sairDoPainel } from '../../acoes';
import {
  alternarAtivacaoDoTipo,
  criarTipoDoCatalogo,
  editarTipoDoCatalogo,
} from './acoes';

export const metadata: Metadata = {
  title: 'Documentos exigidos · Painel',
  // Configuração interna da plataforma: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = '/admin/configuracoes/documentos';

/**
 * A configuração do catálogo de documentos exigidos (tarefa 3.7b, seção 4.4:
 * "a lista deve ser configurável pelo Painel Administrativo, pois a
 * documentação exigida pode variar").
 *
 * Tela de configuração, não de fila: o que se decide aqui vale para **todos** os
 * cadastros abertos ao mesmo tempo. Por isso a permissão é
 * `catalogo_documento.gerenciar`, que a migração `010` reserva ao administrador
 * master, e por isso cada ação diz antes o que ela vai mexer no que já existe.
 */
export default function CatalogoDocumentosPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', CAMINHO);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, CAMINHO),
    acaoSair: sairDoPainel,
    tokenCsrf: tokenCsrfDaPagina('PAINEL', sessao.id),
  };

  // Mesmo tratamento das outras telas do Painel: a pessoa está autenticada, só
  // não tem esta permissão — então a tela diz o que falta em vez de levantar
  // erro ou devolver 404.
  if (!pode(ctx, PERMISSAO_CATALOGO)) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não configura os documentos exigidos">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de mexer na lista de
          documentos que o cadastro pede. Mudar um item aqui passa a valer para todos os cadastros
          abertos, então ela fica com o administrador master. Para pedir acesso, fale com um deles.
        </Aviso>
      </MolduraPainel>
    );
  }

  const visao = visaoDoCatalogo(db, ctx);
  const { resumo } = visao;

  return (
    <MolduraPainel {...moldura}>
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
            Documentos exigidos
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            Esta é a lista que o cadastro pede e que a análise documental cobra. Alterar um item
            vale para todos os cadastros abertos, não só para os próximos.
          </p>
          <p className="text-xs text-muted">
            {`${resumo.ativos} ${resumo.ativos === 1 ? 'tipo em vigor' : 'tipos em vigor'}`}
            {`, ${resumo.obrigatorios} ${resumo.obrigatorios === 1 ? 'obrigatório' : 'obrigatórios'}`}
            {`, ${resumo.condicionais} ${resumo.condicionais === 1 ? 'condicional' : 'condicionais'}`}
            {`, ${resumo.restritos} ${resumo.restritos === 1 ? 'restrito' : 'restritos'}`}
            {resumo.inativos > 0
              ? ` · ${resumo.inativos} ${resumo.inativos === 1 ? 'desativado' : 'desativados'}`
              : ''}
          </p>
        </div>

        <CatalogoDocumentos
          visao={visao}
          tokenCsrf={moldura.tokenCsrf}
          acoes={{
            criar: criarTipoDoCatalogo,
            editar: editarTipoDoCatalogo,
            alternarAtivacao: alternarAtivacaoDoTipo,
          }}
        />
      </div>
    </MolduraPainel>
  );
}
