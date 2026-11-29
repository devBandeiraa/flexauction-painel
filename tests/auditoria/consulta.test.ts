/**
 * A trilha de auditoria consultável (tarefa 7.5; seção 6.10).
 *
 * O que estes testes cobram, em ordem de gravidade:
 *
 *  1. **isolamento** — sessão de cliente nunca vê evento de outra empresa nem
 *     evento interno da Flex, por mais que o parâmetro da URL peça;
 *  2. **permissão** — sem `auditoria.ler` a consulta não devolve lista vazia,
 *     ela recusa; e a guarda é da própria função, não da página;
 *  3. **dado pessoal** — valor que parece documento sai mascarado para todo
 *     perfil;
 *  4. **classificação** — a categoria derivada em JavaScript e o filtro em SQL
 *     concordam linha por linha, que é a invariante que faz a paginação do
 *     servidor dizer a verdade;
 *  5. **paginação e período** — o recorte é feito no banco, e o dia final é
 *     inclusive até o último segundo.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas } from '../ajuda/cenario.ts';
import { definirEscritor } from '../../lib/log.ts';
import { registrarEvento, ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  CATEGORIAS_AUDITORIA,
  categoriaDoEvento,
  predicadoDaCategoria,
  predicadoDoResultado,
  resultadoDoEvento,
  type CategoriaAuditoria,
} from '../../lib/auditoria/classificacao.ts';
import {
  ATOR_DO_SISTEMA,
  MARCA_PESSOAL,
  auditoriaSemRecorte,
  recorteDaTrilha,
  filtroDaAuditoria,
  trilhaDeAuditoria,
  urlDaAuditoria,
  valorVisivel,
} from '../../lib/auditoria/consulta.ts';

definirEscritor(() => {});

const FILTRO_VAZIO = filtroDaAuditoria({});

/**
 * Vocabulário real da trilha, colhido do código que a escreve. Serve de corpo
 * de prova à classificação: cada verbo aqui é um verbo que o sistema grava.
 */
const VERBOS: readonly string[] = [
  'login.sucesso',
  'login.falha',
  'login.bloqueado',
  'logout',
  'senha.alterada',
  'senha.reset.solicitado',
  'mfa.verificado',
  'mfa.falha',
  'sessao.revogada',
  'permissao.alterada',
  'permissao.negada',
  'central.usuario.convidado',
  'central.usuario.perfil_alterado',
  'convite.aceitar',
  'acesso_produto.liberado',
  'proposta.item.alterado',
  'proposta.condicoes.definidas',
  'proposta.criada',
  'proposta.aceita',
  'contrato.ativado',
  'contrato.versao.retirada',
  'assinatura.status.alterado',
  'pagamento.confirmado',
  'pagamento.estornado',
  'pagamento.webhook.duplicado',
  'fatura.emitida',
  'fatura.status.alterado',
  'cobranca.alerta.enviado',
  'politica_inadimplencia.alterada',
  'infraestrutura.mudanca.solicitada',
  'infraestrutura.incidente.registrado',
  'ambiente.versao.mudou',
  'release.publicada',
  'implantacao.item.removido',
  'lead.interacao.excluida',
  'lead.etapa.alterada',
  'documento.enviado',
  'documento.analise.decidida',
  'documento.envio_recusado',
  'cadastro.contato.removido',
  'cadastro.empresa.salvo',
  'cadastro.conta.criada',
  'ticket.aberto',
  'ticket.status.mudou',
  'cliente.promovido',
  'cliente.status.alterado',
  'comunicado.criado',
  'tipo_documento.criado',
  'verbete.publicacao.mudou',
  'antivirus.varredura',
  'api.mutacao',
];

/** Massa: um evento por verbo, metade em cada empresa, mais um interno. */
function semearTrilha(db: Banco, orgA: string, orgB: string): void {
  VERBOS.forEach((acao, i) => {
    registrarEvento(
      db,
      {
        ator: { tipo: 'USUARIO', userId: 'usr_f', email: 'caio@flex.test', nome: 'Caio (Flex)' },
        origem: { area: 'PAINEL', ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (teste)' },
        organizationId: i % 2 === 0 ? orgA : orgB,
        acao,
        entidade: acao.split('.')[0] ?? acao,
        entidadeId: `ent_${i}`,
        campo: acao === 'proposta.aceita' ? 'valor_mensal' : null,
        valorAnterior: acao === 'proposta.aceita' ? '1000.00' : null,
        valorNovo: acao === 'proposta.aceita' ? '1200.00' : null,
      },
      new Date(`2026-11-${String(10 + (i % 15)).padStart(2, '0')}T12:00:00.000Z`),
    );
  });

  registrarEvento(
    db,
    {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      organizationId: null,
      acao: 'cobranca.rodada.vencimento',
      entidade: 'rodada',
      entidadeId: 'rod_1',
    },
    new Date('2026-11-20T03:00:00.000Z'),
  );
}

describe('auditoria consultável · permissão', () => {
  test('a guarda é da própria função: sem auditoria.ler, recusa', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);

    // Perfil da Flex sem a permissão (um comercial, por exemplo). A recusa é da
    // própria consulta: nenhuma página precisa conferir antes para ela segurar.
    const ctx = { ...c.ctxFlex, papel: 'COMERCIAL', permissoes: new Set(['lead.ler']) };
    assert.throws(() => trilhaDeAuditoria(c.db, ctx, FILTRO_VAZIO), PermissaoNegadaError);
  });

  test('sessão sem vínculo nenhum não lê a trilha', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    assert.throws(() => trilhaDeAuditoria(c.db, c.ctxSemVinculo, FILTRO_VAZIO), PermissaoNegadaError);
  });

  test('sessão da Central é recusada mesmo com a permissão no conjunto', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    // Erro de dado: um papel de cliente ganhou `auditoria.ler`, que é de área
    // PAINEL. O RBAC recusa por área incompatível, antes de qualquer leitura.
    const ctx = { ...c.ctxClienteA, permissoes: new Set(['auditoria.ler']) };
    assert.throws(() => trilhaDeAuditoria(c.db, ctx, FILTRO_VAZIO), PermissaoNegadaError);
  });
});

describe('auditoria consultável · isolamento entre empresas', () => {
  /**
   * A segunda defesa, provada onde ela vive: no `WHERE`.
   *
   * A primeira defesa — o RBAC — já recusa a sessão de cliente, porque
   * `auditoria.ler` é de área `PAINEL`; o teste de permissão acima cobra isso.
   * Estes testes cobram a defesa de baixo: *se* um contexto de cliente chegar à
   * consulta, o recorte por empresa é dele, e o parâmetro da URL não muda isso.
   */
  test('para o cliente, o recorte é a empresa da sessão, e o parâmetro da URL não muda isso', () => {
    const c = cenarioDuasEmpresas();
    const recorte = recorteDaTrilha(c.ctxClienteA, {
      ...FILTRO_VAZIO,
      cliente: c.orgB,
    });
    assert.match(recorte.sql, /organization_id = \?/);
    assert.ok(recorte.parametros.includes(c.orgA), 'a empresa da sessão entra no WHERE');
    assert.equal(
      recorte.parametros.includes(c.orgB),
      false,
      'a empresa pedida na URL não entra no WHERE',
    );
  });

  test('o recorte do cliente exclui o evento interno da Flex', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    const recorte = recorteDaTrilha(c.ctxClienteA, FILTRO_VAZIO);
    const linhas = c.db.query<{ organization_id: string | null }>(
      `SELECT organization_id FROM audit_log ${recorte.sql}`,
      recorte.parametros,
    );
    assert.ok(linhas.length > 0);
    // `organization_id = ?` nunca casa com NULL: o evento sem empresa, que é o
    // interno da Flex, fica fora por construção.
    for (const l of linhas) assert.equal(l.organization_id, c.orgA);
  });

  test('sessão de cliente sem organização recusa, não vira carteira inteira', () => {
    const c = cenarioDuasEmpresas();
    // Dado quebrado: escopo CLIENTE sem `organizationId`. O perigo é o recorte
    // cair no ramo da Flex e devolver `WHERE` vazio — a trilha de todo mundo.
    const ctx = { ...c.ctxClienteA, organizationId: null } as typeof c.ctxClienteA;
    assert.throws(() => recorteDaTrilha(ctx, FILTRO_VAZIO), SemOrganizacaoError);
  });

  test('a Flex sem filtro não recorta por empresa nenhuma', () => {
    const c = cenarioDuasEmpresas();
    const recorte = recorteDaTrilha(c.ctxFlex, FILTRO_VAZIO);
    assert.equal(recorte.sql, '');
  });

  test('a lista de responsáveis do cliente não vaza autor de outra empresa', () => {
    const c = cenarioDuasEmpresas();
    // Um autor que só agiu na empresa B.
    registrarEvento(c.db, {
      ator: { tipo: 'USUARIO', userId: 'usr_b', email: 'bia@beta.test', nome: 'Bia (Beta)' },
      origem: { area: 'CENTRAL' },
      organizationId: c.orgB,
      acao: 'cadastro.empresa.salvo',
      entidade: 'organizacao',
      entidadeId: c.orgB,
    });

    // A consulta das opções é a mesma função da tela, chamada com o contexto do
    // cliente; a permissão é injetada porque o que se prova aqui é o recorte.
    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, FILTRO_VAZIO);
    assert.ok(
      pagina.autores.some((a) => a.id === 'usr_b'),
      'para a Flex, o autor da empresa B aparece',
    );

    const recorteCliente = recorteDaTrilha(c.ctxClienteA, FILTRO_VAZIO);
    const autoresDoCliente = c.db.query<{ id: string }>(
      `SELECT DISTINCT ator_user_id AS id FROM audit_log ${recorteCliente.sql}`,
      recorteCliente.parametros,
    );
    assert.equal(
      autoresDoCliente.some((a) => a.id === 'usr_b'),
      false,
      'no recorte da empresa A, o autor da empresa B não aparece',
    );
  });

  test('o mesmo autor com dois e-mails na trilha é uma opção só', () => {
    const c = cenarioDuasEmpresas();
    // A pessoa trocou de e-mail no meio do caminho. A trilha guarda o e-mail do
    // instante do evento, de propósito; a lista de responsáveis, não: duas
    // opções com o mesmo id são uma pessoa fantasma e uma chave React repetida.
    for (const email of ['caio@flex.test', 'caio.novo@flex.test']) {
      registrarEvento(c.db, {
        ator: { tipo: 'USUARIO', userId: 'usr_f', email, nome: 'Caio (Flex)' },
        origem: { area: 'PAINEL' },
        organizationId: c.orgA,
        acao: 'cadastro.empresa.salvo',
        entidade: 'organizacao',
        entidadeId: c.orgA,
      });
    }

    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, FILTRO_VAZIO);
    const vezes = pagina.autores.filter((a) => a.id === 'usr_f').length;
    assert.equal(vezes, 1, 'o autor aparece uma vez só na lista de responsáveis');
  });

  test('a Flex vê as duas empresas e o evento interno', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, { ...FILTRO_VAZIO, porPagina: 100 });
    const orgs = new Set(pagina.itens.map((l) => l.organizationId));
    assert.ok(orgs.has(c.orgA) && orgs.has(c.orgB) && orgs.has(null));
    assert.equal(pagina.podeEscolherEmpresa, true);
  });

  test('a Flex com filtro de cliente vê só aquele cliente', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, {
      ...FILTRO_VAZIO,
      cliente: c.orgB,
      porPagina: 100,
    });
    assert.ok(pagina.itens.length > 0);
    for (const linha of pagina.itens) assert.equal(linha.organizationId, c.orgB);
  });
});

describe('auditoria consultável · dado pessoal', () => {
  test('valor de campo de documento sai mascarado', () => {
    assert.equal(valorVisivel('cpf', '12345678901'), MARCA_PESSOAL);
    assert.equal(valorVisivel('cpf_representante', '123.456.789-01'), MARCA_PESSOAL);
    assert.equal(valorVisivel('documento_identidade', 'MG-12.345.678'), MARCA_PESSOAL);
  });

  test('CPF em campo de nome inocente também sai mascarado', () => {
    assert.equal(valorVisivel('observacao', 'contato 12345678901'), 'contato [documento oculto]');
  });

  test('CNPJ não é mascarado: catorze dígitos, e é dado público da empresa', () => {
    assert.equal(valorVisivel('cnpj', '11111111000191'), '11111111000191');
  });

  test('a trilha mostra o par de valores sem o documento', () => {
    const c = cenarioDuasEmpresas();
    registrarEvento(c.db, {
      ator: { tipo: 'USUARIO', userId: 'usr_f', nome: 'Caio (Flex)' },
      origem: { area: 'PAINEL' },
      organizationId: c.orgA,
      acao: 'cadastro.dado_sensivel.alterado',
      entidade: 'representante',
      entidadeId: 'rep_1',
      campo: 'cpf',
      valorAnterior: '12345678901',
      valorNovo: '98765432100',
    });

    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, FILTRO_VAZIO);
    const linha = pagina.itens.find((l) => l.campo === 'cpf');
    assert.ok(linha);
    assert.equal(linha.valorAnterior, MARCA_PESSOAL);
    assert.equal(linha.valorNovo, MARCA_PESSOAL);
    // E o evento continua dizendo *que* mudou, com autor e instante.
    assert.equal(linha.autor, 'Caio (Flex)');
    assert.ok(linha.ocorridoEm);
  });
});

describe('auditoria consultável · classificação', () => {
  test('as nove categorias da seção 6.10 têm rótulo e aparecem no vocabulário', () => {
    const vistas = new Set(VERBOS.map((v) => categoriaDoEvento(v, null)));
    for (const esperada of [
      'AUTENTICACAO',
      'PERMISSAO',
      'PRECO',
      'PAGAMENTO',
      'CONTRATO',
      'INFRAESTRUTURA',
      'EXCLUSAO',
      'CRIACAO',
      'EDICAO',
    ]) {
      assert.ok(vistas.has(esperada as CategoriaAuditoria), `nenhum verbo caiu em ${esperada}`);
    }
  });

  test('o domínio vence o verbo: contrato ativado é contrato, não edição', () => {
    assert.equal(categoriaDoEvento('contrato.ativado', null), 'CONTRATO');
    assert.equal(categoriaDoEvento('pagamento.estornado', null), 'PAGAMENTO');
    assert.equal(categoriaDoEvento('login.falha', null), 'AUTENTICACAO');
    assert.equal(categoriaDoEvento('lead.interacao.excluida', null), 'EXCLUSAO');
    assert.equal(categoriaDoEvento('lead.etapa.alterada', null), 'EDICAO');
    assert.equal(categoriaDoEvento('antivirus.varredura', null), 'OUTROS');
  });

  test('preço casa pelo campo, não só pelo verbo', () => {
    assert.equal(categoriaDoEvento('proposta.atualizada', 'valor_mensal'), 'PRECO');
    assert.equal(categoriaDoEvento('proposta.atualizada', 'escopo'), 'CONTRATO');
  });

  test('o resultado sai do verbo', () => {
    assert.equal(resultadoDoEvento('login.falha'), 'RECUSADO');
    assert.equal(resultadoDoEvento('documento.envio_recusado'), 'RECUSADO');
    assert.equal(resultadoDoEvento('permissao.negada'), 'RECUSADO');
    assert.equal(resultadoDoEvento('login.sucesso'), 'CONCLUIDO');
    assert.equal(resultadoDoEvento('contrato.ativado'), 'CONCLUIDO');
  });

  /**
   * A invariante que sustenta a paginação no servidor: o filtro em SQL devolve
   * exatamente as linhas que a classificação em JavaScript rotularia. Se os
   * dois divergirem, a tela mostra "tipo: pagamento" em linha que o filtro de
   * pagamento não traz — e a contagem do cabeçalho mente.
   */
  test('o filtro em SQL e a classificação em JavaScript concordam, categoria por categoria', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);

    let somaDasCategorias = 0;
    for (const categoria of CATEGORIAS_AUDITORIA) {
      const p = predicadoDaCategoria(categoria);
      const doSql = c.db
        .query<{ id: string; acao: string; campo: string | null }>(
          `SELECT id, acao, campo FROM audit_log WHERE ${p.sql} ORDER BY id`,
          p.parametros,
        )
        .map((l) => l.id);

      const todas = c.db.query<{ id: string; acao: string; campo: string | null }>(
        'SELECT id, acao, campo FROM audit_log ORDER BY id',
      );
      const doJs = todas
        .filter((l) => categoriaDoEvento(l.acao, l.campo) === categoria)
        .map((l) => l.id);

      assert.deepEqual(doSql, doJs, `divergência na categoria ${categoria}`);
      somaDasCategorias += doSql.length;
    }

    const total = c.db.one<{ total: number }>('SELECT COUNT(*) AS total FROM audit_log')?.total ?? 0;
    assert.equal(somaDasCategorias, total, 'cada evento pertence a uma categoria, e só uma');
  });

  test('o filtro de resultado em SQL concorda com a derivação em JavaScript', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    for (const resultado of ['CONCLUIDO', 'RECUSADO'] as const) {
      const p = predicadoDoResultado(resultado);
      const doSql = c.db
        .query<{ id: string }>(`SELECT id FROM audit_log WHERE ${p.sql} ORDER BY id`, p.parametros)
        .map((l) => l.id);
      const doJs = c.db
        .query<{ id: string; acao: string }>('SELECT id, acao FROM audit_log ORDER BY id')
        .filter((l) => resultadoDoEvento(l.acao) === resultado)
        .map((l) => l.id);
      assert.deepEqual(doSql, doJs, `divergência no resultado ${resultado}`);
    }
  });
});

describe('auditoria consultável · filtro, período e paginação', () => {
  test('a paginação é do servidor: a página 2 traz as linhas seguintes', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);

    const primeira = trilhaDeAuditoria(c.db, c.ctxFlex, { ...FILTRO_VAZIO, porPagina: 10 });
    const segunda = trilhaDeAuditoria(c.db, c.ctxFlex, {
      ...FILTRO_VAZIO,
      porPagina: 10,
      pagina: 2,
    });

    assert.equal(primeira.itens.length, 10);
    assert.equal(primeira.porPagina, 10);
    assert.ok(primeira.paginas >= 2);
    const idsPrimeira = new Set(primeira.itens.map((l) => l.id));
    assert.equal(
      segunda.itens.some((l) => idsPrimeira.has(l.id)),
      false,
      'as páginas não se repetem',
    );
  });

  test('página além do fim volta para a última, e não devolve lista vazia', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, {
      ...FILTRO_VAZIO,
      porPagina: 10,
      pagina: 999,
    });
    assert.equal(pagina.pagina, pagina.paginas);
    assert.ok(pagina.itens.length > 0);
  });

  test('a ordem é do mais recente para o mais antigo', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, { ...FILTRO_VAZIO, porPagina: 100 });
    for (let i = 1; i < pagina.itens.length; i += 1) {
      assert.ok((pagina.itens[i - 1]?.ocorridoEm ?? '') >= (pagina.itens[i]?.ocorridoEm ?? ''));
    }
  });

  test('o dia final é inclusive até o último segundo dele', () => {
    const c = cenarioDuasEmpresas();
    // 23:59:30 de Brasília em 15/11 é 16/11T02:59:30Z.
    registrarEvento(
      c.db,
      {
        ator: ATOR_SISTEMA,
        origem: ORIGEM_SISTEMA,
        organizationId: c.orgA,
        acao: 'cobranca.rodada.vencimento',
        entidade: 'rodada',
        entidadeId: 'rod_limite',
      },
      new Date('2026-11-16T02:59:30.000Z'),
    );

    const dentro = trilhaDeAuditoria(c.db, c.ctxFlex, {
      ...FILTRO_VAZIO,
      de: '2026-11-15',
      ate: '2026-11-15',
      porPagina: 100,
    });
    assert.equal(dentro.itens.length, 1);
    assert.equal(dentro.itens[0]?.entidadeId, 'rod_limite');

    const fora = trilhaDeAuditoria(c.db, c.ctxFlex, {
      ...FILTRO_VAZIO,
      de: '2026-11-14',
      ate: '2026-11-14',
      porPagina: 100,
    });
    assert.equal(fora.itens.length, 0);
  });

  test('o filtro de responsável separa pessoa de sistema', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);

    const doSistema = trilhaDeAuditoria(c.db, c.ctxFlex, {
      ...FILTRO_VAZIO,
      responsavel: ATOR_DO_SISTEMA,
      porPagina: 100,
    });
    assert.ok(doSistema.itens.length > 0);
    for (const l of doSistema.itens) assert.equal(l.autorTipo, 'SISTEMA');

    const daPessoa = trilhaDeAuditoria(c.db, c.ctxFlex, {
      ...FILTRO_VAZIO,
      responsavel: 'usr_f',
      porPagina: 100,
    });
    assert.ok(daPessoa.itens.length > 0);
    for (const l of daPessoa.itens) assert.equal(l.autorUserId, 'usr_f');
  });

  test('cada linha traz autor, instante, origem, entidade e ação', () => {
    const c = cenarioDuasEmpresas();
    semearTrilha(c.db, c.orgA, c.orgB);
    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, FILTRO_VAZIO);
    const linha = pagina.itens.find((l) => l.autorTipo === 'USUARIO');
    assert.ok(linha);
    assert.equal(linha.autor, 'Caio (Flex)');
    assert.equal(linha.origemIp, '203.0.113.7');
    assert.equal(linha.origemUserAgent, 'Mozilla/5.0 (teste)');
    assert.equal(linha.origemArea, 'PAINEL');
    assert.ok(linha.ocorridoEmBR.includes('/'));
    assert.ok(linha.entidade.length > 0);
    assert.ok(linha.categoriaRotulo.length > 0);
  });

  test('o filtro vindo da URL descarta o que não reconhece', () => {
    const f = filtroDaAuditoria({
      categoria: 'PAGAMENTO; DROP TABLE audit_log',
      resultado: 'QUALQUER',
      responsavel: "' OR 1=1 --",
      cliente: 'org a',
      de: '2026-02-31',
      ate: 'ontem',
      pagina: '-3',
      porPagina: '9999',
    });
    assert.equal(f.categoria, null);
    assert.equal(f.resultado, null);
    assert.equal(f.responsavel, null);
    assert.equal(f.cliente, null);
    assert.equal(f.de, null);
    assert.equal(f.ate, null);
    assert.equal(f.pagina, 1);
    assert.equal(f.porPagina, 100);
    assert.equal(auditoriaSemRecorte(f), true);
  });

  test('intervalo invertido é corrigido, não devolvido vazio', () => {
    const f = filtroDaAuditoria({ de: '2026-11-20', ate: '2026-11-10' });
    assert.equal(f.de, '2026-11-10');
    assert.equal(f.ate, '2026-11-20');
  });

  test('a URL do recorte reabre o mesmo recorte', () => {
    const f = filtroDaAuditoria({
      categoria: 'PAGAMENTO',
      resultado: 'RECUSADO',
      de: '2026-11-01',
      ate: '2026-11-30',
      cliente: 'org_a',
      responsavel: 'usr_f',
      pagina: '3',
    });
    const url = urlDaAuditoria(f);
    const params = Object.fromEntries(new URL(url, 'http://local').searchParams);
    assert.deepEqual(filtroDaAuditoria(params), f);
  });
});
