/**
 * Uma implantação `CONCLUIDA`, com o checklist obrigatório inteiro marcado,
 * montada pelo caminho real (tarefa 6.15).
 *
 * Nasceu junto com a trava da seção 7: liberar o acesso ao produto passou a
 * exigir implantação concluída, e os testes de `lib/produto/acesso-produto.ts`
 * precisam dessa condição montada de verdade. Fabricar as linhas por SQL direto
 * não serve: os CHECK da migração 106 amarram estado, data de conclusão e autor
 * de cada item, e inventar esses valores à mão é inventar a prova que o teste
 * deveria colher. Então aqui a implantação nasce do ciclo real — abrir, marcar
 * cada item obrigatório e avançar estado por estado até `CONCLUIDA`.
 */
import assert from 'node:assert/strict';
import { ctxComPapel, type Cenario } from './cenario.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import {
  abrirImplantacao,
  definirConclusaoDoItem,
  fichaDeImplantacao,
  mudarEstadoDaImplantacao,
} from '../../lib/implantacao/implantacao.ts';

/**
 * A escrita de quem implanta, com o ator vindo da sessão.
 *
 * O ator não é um nome fixo porque `audit_log.ator_user_id` referencia `users`:
 * um ator inventado faz a trilha — e com ela a escrita inteira, que é
 * transacional — falhar por chave estrangeira.
 */
export function escritaDe(ctx: Contexto) {
  return {
    ator: {
      tipo: 'USUARIO' as const,
      userId: ctx.userId,
      nome: 'Técnico da implantação',
      email: 'tecnico.imp@flex.test',
    },
    origem: { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' },
  };
}

/**
 * Deixa a empresa pronta para receber acesso ao produto.
 *
 * `TECNICO` é o papel usado porque ele tem `infra.editar` sem ser administrador
 * master: assim o caminho exercitado é o do perfil que realmente implanta.
 */
export function comImplantacaoConcluida(c: Cenario, organizacao: string): string {
  // Sufixo pela empresa: duas chamadas no mesmo banco (Alfa e Beta) criariam
  // dois usuários com o mesmo e-mail sem ele.
  const ctx = ctxComPapel(c.db, 'TECNICO', organizacao, { sufixo: `pronta${organizacao}` });
  const escrita = escritaDe(ctx);

  const aberta = abrirImplantacao(c.db, ctx, organizacao, escrita);
  assert.equal(aberta.ok, true, 'a implantação tinha de abrir');

  const ficha = fichaDeImplantacao(c.db, ctx, organizacao);
  assert.ok(ficha, 'a ficha da implantação tinha de existir');

  for (const item of ficha.itens.filter((i) => i.obrigatorio)) {
    const marcado = definirConclusaoDoItem(
      c.db,
      ctx,
      { organizacaoId: organizacao, id: item.id, concluir: true },
      escrita,
    );
    assert.equal(marcado.ok, true, `o item "${item.titulo}" tinha de ser marcado`);
  }

  // `NAO_INICIADA` não vai direto a `CONCLUIDA`: o caminho passa por
  // `EM_ANDAMENTO` e `HOMOLOGACAO`, e é bom que passe.
  for (const estado of ['EM_ANDAMENTO', 'HOMOLOGACAO', 'CONCLUIDA']) {
    const passo = mudarEstadoDaImplantacao(
      c.db,
      ctx,
      { organizacaoId: organizacao, estado, responsavelUserId: '', observacao: '' },
      escrita,
    );
    assert.equal(passo.ok, true, `a transição para ${estado} tinha de passar`);
  }

  const id = fichaDeImplantacao(c.db, ctx, organizacao)?.id;
  assert.ok(id, 'a implantação tinha de ter id');
  return id;
}
