/**
 * Lista de interessados do Painel (seção 6.2).
 *
 * Três coisas são cobradas aqui com rigor, porque são as que custam caro se
 * estiverem erradas:
 *
 *  1. **quem lê.** A lista atravessa organizações de propósito, então sessão de
 *     cliente e papel sem `lead.ler` têm de bater na porta e não entrar;
 *  2. **o que entra no SQL.** Ordenação, direção, etapa e paginação vêm da URL.
 *     Valor inventado cai no padrão, e nada é concatenado;
 *  3. **o que a lista mostra.** Lead do cadastro público aparece sem ninguém
 *     cadastrar nada, o rascunho fica fora do recorte padrão, e o responsável
 *     de agora é o da atribuição aberta.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { PermissaoNegadaError, EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import {
  filtroDaUrl,
  listarInteressados,
  contagemPorRecorte,
  responsaveisPossiveis,
  urlDoFiltro,
  filtroEstaLimpo,
  rotuloDaOrdenacao,
  CHAVES_ORDENACAO,
  RECORTES_DA_FILA,
  RECORTE_PADRAO,
  SEM_RESPONSAVEL,
  POR_PAGINA_PADRAO,
  type FiltroInteressados,
} from '../../lib/crm/interessados.ts';

const AGORA = T0.toISOString();

type Lead = {
  id: string;
  org: string;
  status?: string;
  razao?: string;
  fantasia?: string | null;
  cnpj?: string;
  protocolo?: string | null;
  criado?: string;
  classificacao?: string | null;
  previsao?: string | null;
  motivo?: string | null;
};

function inserirLead(db: Banco, lead: Lead): string {
  const status = lead.status ?? 'ENVIADO';
  const enviado = status === 'RASCUNHO' ? null : AGORA;
  const protocolo =
    status === 'RASCUNHO' ? null : (lead.protocolo ?? `FX-2026-${lead.id.toUpperCase()}`);
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social,
        nome_fantasia, cnpj, cidade, uf, classificacao, previsao_fechamento_em,
        motivo_perda_id, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Porto Alegre', 'RS', ?, ?, ?, ?, ?)`,
    [
      lead.id,
      lead.org,
      protocolo,
      status,
      lead.criado ?? AGORA,
      enviado,
      lead.razao ?? 'Empresa Teste Ltda',
      lead.fantasia ?? null,
      lead.cnpj ?? '11222333000181',
      lead.classificacao ?? null,
      lead.previsao ?? null,
      lead.motivo ?? (status === 'PERDIDO' ? 'mpd_preco' : null),
      lead.criado ?? AGORA,
      AGORA,
    ],
  );
  return lead.id;
}

/** O cenário comum mais um lead enviado por cada empresa. */
function cenarioComFila(): Cenario {
  const c = cenarioDuasEmpresas();
  inserirLead(c.db, { id: 'led_a1', org: 'org_a', razao: 'Alfa Leilões Ltda' });
  inserirLead(c.db, { id: 'led_b1', org: 'org_b', razao: 'Beta Leilões Ltda' });
  return c;
}

function filtro(ajustes: Partial<FiltroInteressados> = {}): FiltroInteressados {
  return { ...filtroDaUrl(), ...ajustes };
}

describe('interessados — quem pode ler a fila', () => {
  test('a equipe da Flex com lead.ler vê o que chegou de todas as empresas', () => {
    const c = cenarioComFila();
    const pagina = listarInteressados(c.db, c.ctxFlex, filtro());
    assert.equal(pagina.total, 2);
    assert.deepEqual(
      pagina.linhas.map((l) => l.organizationId).sort(),
      ['org_a', 'org_b'],
      'a fila do backoffice é a de todas as organizações',
    );
  });

  test('sessão de cliente é recusada por escopo, mesmo sendo admin da própria empresa', () => {
    const c = cenarioComFila();
    assert.throws(() => listarInteressados(c.db, c.ctxClienteA, filtro()), EscopoIncorretoError);
    assert.throws(() => listarInteressados(c.db, c.ctxClienteB, filtro()), EscopoIncorretoError);
  });

  test('papel da Flex sem lead.ler é recusado por permissão', () => {
    const c = cenarioComFila();
    for (const papel of ['FINANCEIRO', 'SUPORTE', 'TECNICO']) {
      const ctx = ctxComPapel(c.db, papel);
      assert.throws(
        () => listarInteressados(c.db, ctx, filtro()),
        PermissaoNegadaError,
        `${papel} não tem lead.ler e não deveria abrir a fila`,
      );
    }
  });

  test('o comercial tem lead.ler e abre a fila', () => {
    const c = cenarioComFila();
    const ctx = ctxComPapel(c.db, 'COMERCIAL');
    assert.equal(listarInteressados(c.db, ctx, filtro()).total, 2);
  });

  test('contagem e lista de responsáveis passam pelo mesmo porteiro', () => {
    const c = cenarioComFila();
    assert.throws(() => contagemPorRecorte(c.db, c.ctxClienteA, filtro()), EscopoIncorretoError);
    assert.throws(() => responsaveisPossiveis(c.db, c.ctxClienteA), EscopoIncorretoError);
  });
});

describe('interessados — o que a fila mostra', () => {
  test('lead do cadastro público aparece sem ninguém cadastrar nada no Painel', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(listarInteressados(c.db, c.ctxFlex, filtro()).total, 0);
    inserirLead(c.db, { id: 'led_novo', org: 'org_a' });
    const pagina = listarInteressados(c.db, c.ctxFlex, filtro());
    assert.equal(pagina.total, 1);
    assert.equal(pagina.linhas[0]?.id, 'led_novo');
  });

  test('rascunho fica fora do recorte padrão e aparece no recorte próprio', () => {
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, { id: 'led_rasc', org: 'org_a', status: 'RASCUNHO' });
    assert.equal(listarInteressados(c.db, c.ctxFlex, filtro()).total, 0);
    assert.equal(
      listarInteressados(c.db, c.ctxFlex, filtro({ recorte: 'rascunhos' })).total,
      1,
    );
    assert.equal(listarInteressados(c.db, c.ctxFlex, filtro({ recorte: 'todos' })).total, 1);
  });

  test('fechado sai do recorte "em aberto"', () => {
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, { id: 'led_g', org: 'org_a', status: 'GANHO' });
    inserirLead(c.db, { id: 'led_p', org: 'org_b', status: 'PERDIDO' });
    assert.equal(listarInteressados(c.db, c.ctxFlex, filtro()).total, 0);
    assert.equal(listarInteressados(c.db, c.ctxFlex, filtro({ recorte: 'fechados' })).total, 2);
  });

  test('lead excluído logicamente não aparece em nenhum recorte', () => {
    const c = cenarioComFila();
    c.db.run('UPDATE leads SET excluido_em = ? WHERE id = ?', [AGORA, 'led_a1']);
    for (const { chave } of RECORTES_DA_FILA) {
      const pagina = listarInteressados(c.db, c.ctxFlex, filtro({ recorte: chave }));
      assert.ok(
        !pagina.linhas.some((l) => l.id === 'led_a1'),
        `led_a1 apareceu no recorte ${chave}`,
      );
    }
  });

  test('o responsável mostrado é o da atribuição aberta', () => {
    const c = cenarioComFila();
    c.db.run(
      `INSERT INTO lead_atribuicoes
         (id, organization_id, lead_id, responsavel_user_id, responsavel_nome,
          atribuida_em, criado_em, atualizado_em)
       VALUES ('lat_1', 'org_a', 'led_a1', 'usr_f', 'Caio (Flex)', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );
    const linha = listarInteressados(c.db, c.ctxFlex, filtro()).linhas.find(
      (l) => l.id === 'led_a1',
    );
    assert.equal(linha?.responsavelNome, 'Caio (Flex)');
    assert.equal(linha?.responsavelUserId, 'usr_f');

    // Encerrada a atribuição, a linha volta a ficar sem responsável — e não
    // guarda o nome de quem já saiu do caso.
    c.db.run('UPDATE lead_atribuicoes SET encerrada_em = ? WHERE id = ?', [AGORA, 'lat_1']);
    const depois = listarInteressados(c.db, c.ctxFlex, filtro()).linhas.find(
      (l) => l.id === 'led_a1',
    );
    assert.equal(depois?.responsavelNome, null);
  });

  test('o histórico de atribuições não multiplica a linha da lista', () => {
    const c = cenarioComFila();
    for (const [i, encerrada] of [AGORA, AGORA, null].entries()) {
      c.db.run(
        `INSERT INTO lead_atribuicoes
           (id, organization_id, lead_id, responsavel_nome, atribuida_em, encerrada_em,
            criado_em, atualizado_em)
         VALUES (?, 'org_a', 'led_a1', ?, ?, ?, ?, ?)`,
        [`lat_${i}`, `Pessoa ${i}`, AGORA, encerrada, AGORA, AGORA],
      );
    }
    const pagina = listarInteressados(c.db, c.ctxFlex, filtro());
    assert.equal(pagina.linhas.filter((l) => l.id === 'led_a1').length, 1);
    assert.equal(pagina.total, 2);
  });

  test('a lista conta as pendências abertas de cada lead', () => {
    const c = cenarioComFila();
    for (const [i, status] of ['ABERTA', 'ABERTA', 'RESOLVIDA'].entries()) {
      c.db.run(
        `INSERT INTO lead_pendencias
           (id, organization_id, lead_id, tipo, descricao, status, resolvida_em,
            criado_em, atualizado_em)
         VALUES (?, 'org_a', 'led_a1', 'DOCUMENTO', 'Falta o contrato social', ?, ?, ?, ?)`,
        [`pnd_${i}`, status, status === 'RESOLVIDA' ? AGORA : null, AGORA, AGORA],
      );
    }
    const linha = listarInteressados(c.db, c.ctxFlex, filtro()).linhas.find(
      (l) => l.id === 'led_a1',
    );
    assert.equal(linha?.pendenciasAbertas, 2);
  });
});

describe('interessados — filtro, busca e ordenação', () => {
  test('a busca acha por razão social, nome fantasia, protocolo e CNPJ pontuado', () => {
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, {
      id: 'led_x',
      org: 'org_a',
      razao: 'Martelo Leilões Judiciais Ltda',
      fantasia: 'Martelo Digital',
      cnpj: '11222333000181',
      protocolo: 'FX-2026-K7M4PQ',
    });
    inserirLead(c.db, { id: 'led_y', org: 'org_b', razao: 'Outra Empresa SA', cnpj: '99888777000166' });

    const acha = (busca: string) =>
      listarInteressados(c.db, c.ctxFlex, filtro({ busca })).linhas.map((l) => l.id);

    assert.deepEqual(acha('martelo'), ['led_x'], 'razão social, sem caixa');
    assert.deepEqual(acha('Digital'), ['led_x'], 'nome fantasia');
    assert.deepEqual(acha('k7m4pq'), ['led_x'], 'protocolo');
    assert.deepEqual(acha('11.222.333/0001-81'), ['led_x'], 'CNPJ como a pessoa digita');
    assert.deepEqual(acha('222333'), ['led_x'], 'pedaço do CNPJ');
    assert.deepEqual(acha('nada disso'), []);
  });

  test('busca com dois dígitos não vira filtro de CNPJ', () => {
    // "11" bateria em quase todo CNPJ e devolveria a fila inteira como se
    // fosse resultado de busca.
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, { id: 'led_x', org: 'org_a', razao: 'Alfa', cnpj: '11222333000181' });
    assert.deepEqual(listarInteressados(c.db, c.ctxFlex, filtro({ busca: '11' })).linhas, []);
  });

  test('a busca não interpreta % nem _ como curinga de quem digitou', () => {
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, { id: 'led_x', org: 'org_a', razao: 'Alfa Leilões' });
    // Hoje `%` passa para o LIKE e casa com tudo. O teste registra o
    // comportamento esperado: busca é texto, não padrão.
    const ids = listarInteressados(c.db, c.ctxFlex, filtro({ busca: '%' })).linhas.map((l) => l.id);
    assert.deepEqual(ids, [], 'o curinga digitado não deve devolver a fila inteira');
  });

  test('filtro por etapa usa o mapa de D-006, não uma segunda lista', () => {
    const c = cenarioDuasEmpresas();
    // EM_ANALISE e AGUARDANDO_DOCUMENTOS caem na mesma etapa do funil.
    inserirLead(c.db, { id: 'led_1', org: 'org_a', status: 'EM_ANALISE' });
    inserirLead(c.db, { id: 'led_2', org: 'org_b', status: 'AGUARDANDO_DOCUMENTOS' });
    const ids = listarInteressados(c.db, c.ctxFlex, filtro({ etapa: 'EM_ANALISE' })).linhas.map(
      (l) => l.id,
    );
    assert.deepEqual(ids.sort(), ['led_1', 'led_2']);
  });

  test('filtro por classificação e por canal de origem', () => {
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, { id: 'led_q', org: 'org_a', classificacao: 'QUENTE' });
    inserirLead(c.db, { id: 'led_f', org: 'org_b', classificacao: 'FRIO' });
    c.db.run(
      `INSERT INTO lead_origens (id, organization_id, lead_id, canal, campanha, criado_em, atualizado_em)
       VALUES ('lor_1', 'org_a', 'led_q', 'ANUNCIO', 'leilao-2026', ?, ?)`,
      [AGORA, AGORA],
    );

    assert.deepEqual(
      listarInteressados(c.db, c.ctxFlex, filtro({ classificacao: 'QUENTE' })).linhas.map((l) => l.id),
      ['led_q'],
    );
    assert.deepEqual(
      listarInteressados(c.db, c.ctxFlex, filtro({ canal: 'ANUNCIO' })).linhas.map((l) => l.id),
      ['led_q'],
    );
    // Sem linha em `lead_origens`, o lead conta como canal não informado.
    assert.deepEqual(
      listarInteressados(c.db, c.ctxFlex, filtro({ canal: 'NAO_INFORMADO' })).linhas.map((l) => l.id),
      ['led_f'],
    );
  });

  test('o filtro "sem responsável" é a fila que ninguém pegou', () => {
    const c = cenarioComFila();
    c.db.run(
      `INSERT INTO lead_atribuicoes
         (id, organization_id, lead_id, responsavel_user_id, responsavel_nome,
          atribuida_em, criado_em, atualizado_em)
       VALUES ('lat_1', 'org_a', 'led_a1', 'usr_f', 'Caio (Flex)', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );
    assert.deepEqual(
      listarInteressados(c.db, c.ctxFlex, filtro({ responsavel: SEM_RESPONSAVEL })).linhas.map(
        (l) => l.id,
      ),
      ['led_b1'],
    );
    assert.deepEqual(
      listarInteressados(c.db, c.ctxFlex, filtro({ responsavel: 'usr_f' })).linhas.map((l) => l.id),
      ['led_a1'],
    );
  });

  test('ordenação por empresa respeita a direção pedida', () => {
    const c = cenarioComFila();
    const nomes = (direcao: 'asc' | 'desc') =>
      listarInteressados(c.db, c.ctxFlex, filtro({ ordenarPor: 'empresa', direcao })).linhas.map(
        (l) => l.razaoSocial,
      );
    assert.deepEqual(nomes('asc'), ['Alfa Leilões Ltda', 'Beta Leilões Ltda']);
    assert.deepEqual(nomes('desc'), ['Beta Leilões Ltda', 'Alfa Leilões Ltda']);
  });

  test('sem previsão de fechamento vai para o fim nos dois sentidos', () => {
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, { id: 'led_com', org: 'org_a', previsao: '2026-12-20' });
    inserirLead(c.db, { id: 'led_sem', org: 'org_b' });
    for (const direcao of ['asc', 'desc'] as const) {
      const ids = listarInteressados(
        c.db,
        c.ctxFlex,
        filtro({ ordenarPor: 'previsao', direcao }),
      ).linhas.map((l) => l.id);
      assert.deepEqual(ids, ['led_com', 'led_sem'], `direção ${direcao}`);
    }
  });

  test('toda ordenação tem rótulo de tela e ordena de verdade', () => {
    const c = cenarioComFila();
    for (const chave of CHAVES_ORDENACAO) {
      assert.ok(rotuloDaOrdenacao(chave).length > 0, `sem rótulo em ${chave}`);
      assert.equal(
        listarInteressados(c.db, c.ctxFlex, filtro({ ordenarPor: chave })).linhas.length,
        2,
      );
    }
  });
});

describe('interessados — paginação', () => {
  /**
   * Uma organização por lead: o banco aceita um só cadastro aberto por empresa
   * (`idx_leads_org_aberto`), e a fila de verdade é assim mesmo — cada
   * interessado é uma empresa diferente.
   */
  function cenarioCom(n: number): Cenario {
    const c = cenarioDuasEmpresas();
    for (let i = 0; i < n; i += 1) {
      const sufixo = String(i).padStart(3, '0');
      c.db.run(
        `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?)`,
        [`org_p${sufixo}`, `Empresa ${sufixo} Ltda`, AGORA, AGORA],
      );
      inserirLead(c.db, {
        id: `led_${sufixo}`,
        org: `org_p${sufixo}`,
        razao: `Empresa ${sufixo} Ltda`,
        // Datas distintas para a ordenação por entrada ser determinística.
        criado: new Date(T0.getTime() + i * 60_000).toISOString(),
      });
    }
    return c;
  }

  test('a página devolve o intervalo e o total certos', () => {
    const c = cenarioCom(7);
    const p1 = listarInteressados(c.db, c.ctxFlex, filtro({ porPagina: 3, pagina: 1 }));
    assert.equal(p1.total, 7);
    assert.equal(p1.paginas, 3);
    assert.equal(p1.linhas.length, 3);
    assert.equal(p1.primeiro, 1);
    assert.equal(p1.ultimo, 3);

    const p3 = listarInteressados(c.db, c.ctxFlex, filtro({ porPagina: 3, pagina: 3 }));
    assert.equal(p3.linhas.length, 1);
    assert.equal(p3.primeiro, 7);
    assert.equal(p3.ultimo, 7);
  });

  test('página além do fim mostra a última com conteúdo', () => {
    const c = cenarioCom(4);
    const p = listarInteressados(c.db, c.ctxFlex, filtro({ porPagina: 2, pagina: 99 }));
    assert.equal(p.pagina, 2);
    assert.equal(p.linhas.length, 2);
  });

  test('nenhuma página repete ou perde lead', () => {
    const c = cenarioCom(10);
    const vistos: string[] = [];
    for (let pagina = 1; pagina <= 4; pagina += 1) {
      vistos.push(
        ...listarInteressados(c.db, c.ctxFlex, filtro({ porPagina: 3, pagina })).linhas.map(
          (l) => l.id,
        ),
      );
    }
    assert.equal(vistos.length, 10);
    assert.equal(new Set(vistos).size, 10);
  });

  test('fila vazia tem intervalo zerado, não "1–0 de 0"', () => {
    const c = cenarioDuasEmpresas();
    const p = listarInteressados(c.db, c.ctxFlex, filtro());
    assert.deepEqual([p.total, p.primeiro, p.ultimo, p.paginas], [0, 0, 0, 1]);
  });
});

describe('interessados — a URL como entrada', () => {
  test('o padrão é o recorte em aberto, mais recentes primeiro', () => {
    const f = filtroDaUrl();
    assert.equal(f.recorte, RECORTE_PADRAO);
    assert.equal(f.ordenarPor, 'recentes');
    assert.equal(f.direcao, 'desc');
    assert.equal(f.pagina, 1);
    assert.equal(f.porPagina, POR_PAGINA_PADRAO);
    assert.ok(filtroEstaLimpo(f));
  });

  test('valor inventado cai no padrão em vez de virar erro de tela', () => {
    const f = filtroDaUrl({
      recorte: 'tudo-que-existe',
      etapa: 'INVENTADA',
      classificacao: 'MORNISSIMO',
      canal: 'TELEPATIA',
      responsavel: 'org_b',
      ordenar: 'razao_social; DROP TABLE leads',
      direcao: 'aleatoria',
      pagina: '-3',
      porPagina: '9999',
    });
    assert.equal(f.recorte, RECORTE_PADRAO);
    assert.equal(f.etapa, null);
    assert.equal(f.classificacao, null);
    assert.equal(f.canal, null);
    assert.equal(f.responsavel, null, 'id que não é de usuário não filtra responsável');
    assert.equal(f.ordenarPor, 'recentes');
    assert.equal(f.direcao, 'desc');
    assert.equal(f.pagina, 1);
    assert.equal(f.porPagina, 100, 'por página tem teto');
  });

  test('ordenação inventada não chega ao SQL', () => {
    const c = cenarioComFila();
    const f = filtroDaUrl({ ordenar: "l.id) UNION SELECT * FROM users --" });
    // Se a chave de ordenação fosse interpolada, isto explodiria ou vazaria.
    const pagina = listarInteressados(c.db, c.ctxFlex, f);
    assert.equal(pagina.total, 2);
  });

  test('parâmetro repetido na URL usa o primeiro, não o array', () => {
    const f = filtroDaUrl({ recorte: ['rascunhos', 'todos'], busca: ['alfa'] });
    assert.equal(f.recorte, 'rascunhos');
    assert.equal(f.busca, 'alfa');
  });

  test('busca longa é cortada antes de virar LIKE gigante', () => {
    const f = filtroDaUrl({ busca: 'a'.repeat(500) });
    assert.equal(f.busca.length, 120);
  });

  test('a URL do filtro omite o que é padrão e preserva o que não é', () => {
    assert.equal(urlDoFiltro(filtroDaUrl()), '/admin/interessados');
    const url = urlDoFiltro(filtro({ recorte: 'novos', busca: 'alfa & cia', pagina: 3 }));
    assert.ok(url.startsWith('/admin/interessados?'));
    assert.ok(url.includes('recorte=novos'));
    assert.ok(url.includes('busca=alfa+%26+cia'), url);
    assert.ok(url.includes('pagina=3'));
  });

  test('ida e volta pela URL devolve o mesmo filtro', () => {
    const original = filtro({
      recorte: 'todos',
      etapa: 'PROPOSTA',
      classificacao: 'QUENTE',
      canal: 'INDICACAO',
      busca: 'martelo',
      ordenarPor: 'empresa',
      direcao: 'desc',
      pagina: 2,
      porPagina: 50,
    });
    const url = new URL(urlDoFiltro(original), 'http://localhost');
    const params = Object.fromEntries(url.searchParams.entries());
    assert.deepEqual(filtroDaUrl(params), original);
  });
});

describe('interessados — contagem por recorte e responsáveis', () => {
  test('a contagem do recorte respeita os outros filtros', () => {
    const c = cenarioDuasEmpresas();
    inserirLead(c.db, { id: 'led_1', org: 'org_a', razao: 'Alfa Leilões', status: 'ENVIADO' });
    inserirLead(c.db, { id: 'led_2', org: 'org_b', razao: 'Beta Leilões', status: 'ENVIADO' });
    inserirLead(c.db, { id: 'led_3', org: 'org_a', razao: 'Alfa Segunda', status: 'GANHO' });

    const semBusca = contagemPorRecorte(c.db, c.ctxFlex, filtro());
    assert.equal(semBusca.novos, 2);
    assert.equal(semBusca.fechados, 1);
    assert.equal(semBusca.todos, 3);

    const comBusca = contagemPorRecorte(c.db, c.ctxFlex, filtro({ busca: 'alfa' }));
    assert.equal(comBusca.novos, 1, 'a aba conta o que a lista mostraria');
    assert.equal(comBusca.todos, 2);
  });

  test('só quem pode receber interessado entra na lista de responsáveis', () => {
    const c = cenarioDuasEmpresas();
    ctxComPapel(c.db, 'COMERCIAL');
    ctxComPapel(c.db, 'SUPORTE');
    const nomes = responsaveisPossiveis(c.db, c.ctxFlex).map((r) => r.nome);
    assert.ok(nomes.includes('COMERCIAL'), 'comercial tem lead.atribuir');
    assert.ok(nomes.includes('Caio (Flex)'), 'o admin master tem tudo');
    assert.ok(!nomes.includes('SUPORTE'), 'suporte não recebe interessado');
    assert.ok(!nomes.some((n) => n.includes('Ana') || n.includes('Bia')), 'cliente nunca entra');
  });

  test('usuário desligado ou bloqueado sai da lista de responsáveis', () => {
    const c = cenarioDuasEmpresas();
    const antes = responsaveisPossiveis(c.db, c.ctxFlex).length;
    c.db.run('UPDATE users SET ativo = 0 WHERE id = ?', ['usr_f']);
    assert.equal(responsaveisPossiveis(c.db, c.ctxFlex).length, antes - 1);
  });
});
