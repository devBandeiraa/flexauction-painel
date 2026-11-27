/**
 * As guardas que a varredura da 4.0 pôs em leitura exportada fora do cadastro.
 *
 * `papeis-central.test.ts` cobre o cadastro visto da Central. Aqui ficam as
 * três leituras do lado do Painel que a varredura (D-250, D-252) encontrou sem
 * guarda própria e que nenhuma matriz alcançava:
 *
 *  * `organizacaoDoDocumento` resolvia o tenant de um dossiê conferindo só a
 *    área (`ctx.escopo !== 'FLEX'`). Área não é permissão: TECNICO entra pelo
 *    Painel e não tem `documento.ler`;
 *  * `motivosDePerdaAtivos` e `motivoDePerda` entregavam o vocabulário
 *    comercial da Flex sem nenhum contexto — nem assinatura para guardar;
 *  * `complementacoesVisiveis` chamava o apoio privado direto, sem passar pela
 *    irmã guardada: guarda emprestada do chamador, que é o desenho que a
 *    varredura veio desfazer.
 *
 * A recusa conferida é a de permissão ou escopo, nunca "deu algum erro".
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0 } from '../ajuda/cenario.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao } from '../../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import { organizacaoDoDocumento } from '../../lib/documentos/acesso.ts';
import { motivoDePerda, motivosDePerdaAtivos } from '../../lib/crm/funil.ts';
import { complementacoesVisiveis } from '../../lib/cadastro/complementacao.ts';

definirEscritor(() => {});

function recusouPorPermissao(acao: () => unknown): boolean {
  try {
    acao();
    return false;
  } catch (erro) {
    return erro instanceof PermissaoNegadaError || erro instanceof EscopoIncorretoError;
  }
}

describe('guardas da varredura 4.0', () => {
  test('organizacaoDoDocumento exige documento.ler, não só a área', () => {
    const c = cenarioDuasEmpresas();
    const iso = T0.toISOString();
    c.db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, titulo, criado_em, atualizado_em)
       SELECT 'doc_guarda', ?, id, 'Contrato social', ?, ? FROM tipos_documento LIMIT 1`,
      [c.orgA, iso, iso],
    );

    // TECNICO da Flex: entra no Painel, não tem `documento.ler`.
    const tecnico = ctxComPapel(c.db, 'TECNICO');
    assert.ok(recusouPorPermissao(() => organizacaoDoDocumento(c.db, tecnico, 'doc_guarda')));

    // Quem tem a permissão continua resolvendo o tenant.
    assert.equal(organizacaoDoDocumento(c.db, c.ctxFlex, 'doc_guarda'), c.orgA);

    // Sessão de cliente não resolve tenant de dossiê nenhum.
    assert.ok(recusouPorPermissao(() => organizacaoDoDocumento(c.db, c.ctxClienteA, 'doc_guarda')));
    c.db.close();
  });

  test('o catálogo de motivos de perda é do backoffice', () => {
    const c = cenarioDuasEmpresas();
    const suporte = ctxComPapel(c.db, 'SUPORTE'); // sem `lead.ler`
    assert.ok(recusouPorPermissao(() => motivosDePerdaAtivos(c.db, suporte)));
    assert.ok(recusouPorPermissao(() => motivoDePerda(c.db, suporte, 'mpd_preco')));
    assert.ok(recusouPorPermissao(() => motivosDePerdaAtivos(c.db, c.ctxClienteA)));
    assert.doesNotThrow(() => motivosDePerdaAtivos(c.db, c.ctxFlex));
    c.db.close();
  });

  test('complementacoesVisiveis tem guarda própria, não a do chamador', () => {
    const c = cenarioDuasEmpresas();
    const iso = T0.toISOString();
    c.db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                          criado_em, atualizado_em)
       VALUES ('lead_guarda', ?, 'RASCUNHO', ?, 'Alfa Leilões Ltda', '11111111000191', ?, ?)`,
      [c.orgA, iso, iso, iso],
    );
    // Papel da empresa com toda permissão revogada: continua autenticado e
    // continua na empresa dona do cadastro — só não pode mais ler.
    const consulta = ctxComPapel(c.db, 'CLIENTE_CONSULTA', c.orgA);
    assert.doesNotThrow(() => complementacoesVisiveis(c.db, consulta, 'lead_guarda'));

    c.db.run(
      `DELETE FROM role_permissions
        WHERE role_id = (SELECT id FROM roles WHERE chave = 'CLIENTE_CONSULTA')`,
    );
    const { sessao } = criarSessao(
      c.db,
      { userId: consulta.userId, escopo: 'CLIENTE', organizationId: c.orgA },
      T0,
    );
    const semPermissao = contextoDaSessao(c.db, sessao);
    assert.ok(recusouPorPermissao(() => complementacoesVisiveis(c.db, semPermissao, 'lead_guarda')));
    c.db.close();
  });
});
