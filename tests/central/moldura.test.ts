/**
 * Moldura da Central: identidade do cabeçalho e navegação (tarefa 4.1).
 *
 * O que este arquivo afirma:
 *
 *  1. **a identidade é da empresa da sessão**, e a de Beta não aparece na
 *     sessão de Alfa nem com as duas empresas no mesmo banco;
 *  2. **a leitura tem guarda própria**: sessão da equipe Flex é recusada por
 *     escopo, porque a Flex vê a ficha do cliente no Painel, com `cliente.ler`
 *     e com trilha, e não pela moldura da Central;
 *  3. **a navegação não oferece o que o perfil não abre**: o item do cadastro
 *     exige `cadastro.ler`, a mesma chave que a biblioteca do cadastro confere
 *     (D-278), e por isso nenhum item leva a uma tela de "sem permissão";
 *  4. **"Início" é página atual só na raiz** — a marcação por prefixo
 *     acenderia o item em toda tela da área.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel } from '../ajuda/cenario.ts';
import { identidadeDaCentral } from '../../lib/central/identidade.ts';
import { EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import { definirEscritor } from '../../lib/log.ts';

// `navegacao.ts` é código de tela e importa pelo alias `@/`, que o Node não
// resolve sozinho. `next-falso.ts` registra o gancho de resolução, e por isso a
// navegação entra por `await import`: depois do gancho, não junto dele.
import '../ajuda/next-falso.ts';
const { navegacaoDaCentral } = await import('../../components/central/navegacao.ts');

definirEscritor(() => {});

describe('identidade do cabeçalho da Central', () => {
  test('cada empresa recebe o próprio nome, e nunca o da outra', () => {
    const cenario = cenarioDuasEmpresas();

    const alfa = identidadeDaCentral(cenario.db, cenario.ctxClienteA);
    const beta = identidadeDaCentral(cenario.db, cenario.ctxClienteB);

    assert.equal(alfa.empresa, 'Alfa Leilões Ltda');
    assert.equal(alfa.usuario.nome, 'Ana (Alfa)');
    assert.equal(beta.empresa, 'Beta Leilões Ltda');
    assert.notEqual(alfa.empresa, beta.empresa);
  });

  test('o nome fantasia vence a razão social quando existe', () => {
    const cenario = cenarioDuasEmpresas();
    cenario.db.run('UPDATE organizations SET nome_fantasia = ? WHERE id = ?', [
      'Alfa Leilões',
      cenario.orgA,
    ]);

    assert.equal(identidadeDaCentral(cenario.db, cenario.ctxClienteA).empresa, 'Alfa Leilões');
  });

  test('o perfil sai pelo nome do papel, não pela chave', () => {
    const cenario = cenarioDuasEmpresas();
    const papel = cenario.db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [
      cenario.ctxClienteA.papel,
    ]);

    assert.equal(identidadeDaCentral(cenario.db, cenario.ctxClienteA).usuario.papel, papel?.nome);
    assert.notEqual(papel?.nome, cenario.ctxClienteA.papel);
  });

  test('sessão da equipe Flex é recusada por escopo', () => {
    const cenario = cenarioDuasEmpresas();

    assert.throws(
      () => identidadeDaCentral(cenario.db, cenario.ctxFlex),
      (erro: unknown) => erro instanceof EscopoIncorretoError,
    );
  });

  test('sessão de cliente sem organização não devolve dado de empresa nenhuma', () => {
    const cenario = cenarioDuasEmpresas();
    // Vínculo sem organização: o contexto fica sem `organizationId`, e a
    // leitura precisa parar — não escolher uma empresa qualquer.
    cenario.db.run('UPDATE memberships SET organization_id = NULL WHERE user_id = ?', ['usr_a']);
    const semOrg = { ...cenario.ctxClienteA, organizationId: null };

    assert.throws(
      () => identidadeDaCentral(cenario.db, semOrg),
      (erro: unknown) => erro instanceof SemOrganizacaoError,
    );
  });
});

describe('a navegação da Central não oferece o que o perfil não abre', () => {
  const PAPEIS = [
    'CLIENTE_ADMIN',
    'CLIENTE_FINANCEIRO',
    'CLIENTE_TECNICO',
    'CLIENTE_CONSULTA',
    'CLIENTE_REPRESENTANTE_LEGAL',
  ] as const;

  /**
   * `contrato.ler` é de administrador, financeiro, consulta e representante
   * legal — e **não** do técnico (`001_base.sql`). É a diferença que o item da
   * tarefa 4.10 introduz nesta lista, e o aceite (`contrato.aceitar`, só do
   * legal) não muda o menu: ler e aceitar são coisas diferentes.
   */
  const COM_CONTRATO = ['CLIENTE_ADMIN', 'CLIENTE_FINANCEIRO', 'CLIENTE_CONSULTA', 'CLIENTE_REPRESENTANTE_LEGAL'];

  /** `acesso_produto.usar`: só administrador e técnico (`001_base.sql`). */
  const COM_ACESSO = ['CLIENTE_ADMIN', 'CLIENTE_TECNICO'];

  /**
   * `financeiro.ler`: todos menos o técnico (`001_base.sql`). É o item de
   * pagamentos da tarefa 5.3 — quem não vê valor não vê a página, e o menu não
   * leva a uma recusa.
   */
  const COM_FINANCEIRO = [
    'CLIENTE_ADMIN',
    'CLIENTE_FINANCEIRO',
    'CLIENTE_CONSULTA',
    'CLIENTE_REPRESENTANTE_LEGAL',
  ];

  /**
   * `infra.ler`: administrador, técnico e consulta (`001_base.sql`) — e **não**
   * o financeiro nem o representante legal. É o item da tarefa 6.4: quem não vê
   * ambiente não vê a página, e o menu não leva a uma recusa.
   */
  const COM_INFRA = ['CLIENTE_ADMIN', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA'];

  test('todo perfil de cliente vê início, cadastro, minha empresa e documentos', () => {
    const cenario = cenarioDuasEmpresas();

    for (const papel of PAPEIS) {
      const ctx = ctxComPapel(cenario.db, papel);
      assert.deepEqual(
        navegacaoDaCentral(ctx, '/central').map((item) => item.href),
        [
          '/central',
          '/central/cadastro',
          '/central/minha-empresa',
          '/central/contatos',
          '/central/documentos',
          // "Usuários" só para quem administra a conta: `usuario.ler` é do
          // administrador da empresa, e de nenhum outro perfil de cliente
          // (`001_base.sql`). É a diferença que o item novo da tarefa 4.8
          // introduz nesta lista.
          ...(papel === 'CLIENTE_ADMIN' ? ['/central/usuarios'] : []),
          ...(COM_CONTRATO.includes(papel) ? ['/central/contratos'] : []),
          // "Acesso" segue `acesso_produto.usar`, que é do administrador e do
          // técnico, e de mais ninguém (`001_base.sql`). É a diferença que o
          // item da tarefa 4.13 introduz nesta lista — e ele aparece mesmo com
          // o ambiente ainda bloqueado, porque a tela é onde a empresa
          // descobre o que falta.
          ...(COM_ACESSO.includes(papel) ? ['/central/acesso'] : []),
          // Os dois itens do financeiro seguem a mesma chave de leitura
          // (`financeiro.ler`): quem vê a fatura vê para onde ela é enviada.
          // "Dados de cobrança" (tarefa 5.9) aparece também para quem não
          // grava — a tela existe em leitura, e é ela que diz onde o dado é
          // mantido.
          ...(COM_FINANCEIRO.includes(papel)
            ? ['/central/pagamentos', '/central/cobranca']
            : []),
          ...(COM_INFRA.includes(papel) ? ['/central/infraestrutura'] : []),
          // "Chamados" segue `suporte.ler`, que todo perfil de cliente tem
          // (`001_base.sql`): acompanhar o atendimento da empresa não é
          // privilégio de ninguém. Quem **abre** chamado é outro recorte
          // (`ticket.abrir`), e ele não decide o item — a tela existe em
          // leitura, e é ela que diz de quem é o ato. Tarefa 6.11.
          '/central/suporte',
          // "Ajuda" segue a mesma `suporte.ler`: base de conhecimento, perguntas
          // frequentes e comunicados são o mesmo recorte de suporte, e quem
          // acompanha o chamado é quem procura a resposta antes de abrir um.
          // Tarefa 6.14.
          '/central/ajuda',
          // "Segurança" é o segundo fator da própria conta (tarefa 4.14). Não
          // segue permissão, e sim o papel: a seção 8 oferece o fator ao
          // administrador do cliente, e é a conta dele que ele administra —
          // permissão descreve o que um papel faz sobre os dados da empresa.
          ...(papel === 'CLIENTE_ADMIN' ? ['/central/seguranca'] : []),
        ],
        `navegação inesperada para ${papel}`,
      );
    }
  });

  test('sem `cadastro.ler` o item do cadastro desaparece, e os documentos ficam', () => {
    const cenario = cenarioDuasEmpresas();
    const ctx = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA', 'org_a', { sufixo: 'sem_cadastro' });
    const semCadastro = {
      ...ctx,
      permissoes: new Set([...ctx.permissoes].filter((chave) => chave !== 'cadastro.ler')),
    };

    // A pasta de documentos e os contratos têm permissão própria
    // (`documento.ler`, tarefa 4.7; `contrato.ler`, tarefa 4.10): perder o
    // cadastro não leva nenhum dos dois junto.
    assert.deepEqual(
      navegacaoDaCentral(semCadastro, '/central').map((item) => item.href),
      [
        '/central',
        '/central/documentos',
        '/central/contratos',
        '/central/pagamentos',
        '/central/cobranca',
        '/central/infraestrutura',
        '/central/suporte',
        '/central/ajuda',
      ],
    );
  });

  test('sem `documento.ler` o item dos documentos desaparece', () => {
    const cenario = cenarioDuasEmpresas();
    const ctx = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA', 'org_a', { sufixo: 'sem_documento' });
    const semDocumento = {
      ...ctx,
      permissoes: new Set([...ctx.permissoes].filter((chave) => chave !== 'documento.ler')),
    };

    assert.deepEqual(
      navegacaoDaCentral(semDocumento, '/central')
        .map((item) => item.href)
        .filter((href) => href === '/central/documentos'),
      [],
    );
  });

  test('"Início" é página atual só na raiz', () => {
    const cenario = cenarioDuasEmpresas();
    const ctx = cenario.ctxClienteA;

    const naRaiz = navegacaoDaCentral(ctx, '/central');
    assert.equal(naRaiz[0]?.atual, true);
    assert.equal(naRaiz[1]?.atual, false);

    const noCadastro = navegacaoDaCentral(ctx, '/central/cadastro/empresa');
    assert.equal(noCadastro[0]?.atual, false);
    assert.equal(noCadastro[1]?.atual, true);
  });
});
