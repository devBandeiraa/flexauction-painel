/**
 * Isolamento entre empresas na superfície da fase 7 (tarefa 7.11, seção 8).
 *
 * `tests/isolamento.test.ts` prova o **mecanismo** (a organização vem da
 * sessão, o repositório recusa consulta sem filtro); `isolamento-cadastro`,
 * `isolamento-comercial`, `isolamento-central`, `isolamento-financeiro` e
 * `isolamento-infraestrutura` provam as entidades das fases 2 a 6. Este
 * arquivo faz o mesmo pelas superfícies que a fase 7 criou: a **trilha de
 * auditoria consultável** (7.5), os **relatórios de gestão** e sua
 * **exportação** (7.8 e 7.9), o **dashboard executivo** (7.1 a 7.3) e o
 * **centro de notificações** com preferências e histórico de envio (7.7).
 *
 * As superfícies da fase 7 têm duas naturezas, e o ataque é outro em cada uma:
 *
 *  - **o que é só da Flex** (relatório, exportação, dashboard, trilha): não há
 *    recorte por sessão porque a carteira inteira é o assunto. Aqui o que
 *    isola é o **escopo**: nenhuma sessão de cliente passa, e a guarda é da
 *    própria função, não emprestada da página (D-250). A segunda linha é o
 *    filtro de empresa: pedir `?cliente=` de uma empresa não pode deixar
 *    escapar dado de quem está fora do recorte pedido;
 *  - **o que é do cliente** (caixa de notificações, preferências, histórico de
 *    envio): o recorte vem da sessão e nunca da requisição, e o id da
 *    notificação da outra empresa não alcança nem para ler, nem para marcar
 *    como lida, nem para despachar.
 *
 * Cinco blocos, quatro de ataque e um de controle:
 *
 *  1. **a leitura não mistura empresas.** Com as duas empresas cheias de massa
 *     equivalente, nenhuma leitura de Alfa deixa escapar uma agulha de Beta —
 *     id e título da notificação, endereço do envio, id do evento de trilha,
 *     nome do cliente na carteira. O teste varre o JSON da resposta inteira, e
 *     não um campo escolhido a dedo: campo novo acrescentado depois cai dentro
 *     da varredura sem ninguém lembrar de incluí-lo. E cada agulha aparece de
 *     fato na resposta da **própria** empresa, que é o que faz a varredura
 *     poder falhar;
 *  2. **id ou parâmetro da outra empresa não alcança o alvo.** Alfa manda o id
 *     de uma notificação de Beta e o `?cliente=` de Beta — e o dado de Beta
 *     **fica como estava**: a conferência do efeito no banco é o que separa
 *     recusa de verdade de recusa decorativa;
 *  3. **a recusa não revela a existência.** Id e empresa de Beta recebem a
 *     mesma resposta que id e empresa inventados. Diferença entre as duas
 *     transforma a lista de ids num oráculo do que existe na outra empresa;
 *  4. **a sessão não troca de lado.** Sessão de cliente é recusada em todas as
 *     portas da Flex (os oito relatórios, a exportação, as três visões do
 *     dashboard, a trilha), inclusive quando o cliente pede a **própria**
 *     empresa no parâmetro; sessão da Flex não enxerga aviso de Central; e
 *     sessão sem vínculo não tem caixa alguma. Entra aqui também a escrita:
 *     `notificar` recusa mandar aviso da empresa de Alfa para quem é de Beta.
 *
 * E o controle, que não é ataque: as mesmas funções, com o alvo da própria
 * empresa e a sessão certa, alcançam. Sem ele o arquivo passaria inteiro com
 * todas as funções quebradas devolvendo vazio.
 *
 * **A camada acima não está aqui, e por quê.** As Server Actions e as páginas
 * derivam a organização da sessão (D-100) e passam por estas funções, que
 * conferem a guarda na primeira linha. Quem prova sessão e CSRF de verdade são
 * os e2e de cada tela.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from './ajuda/cenario.ts';
import type { Banco } from '../lib/db/driver.ts';
import { criarSessao } from '../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../lib/tenant/contexto.ts';
import { definirEscritor } from '../lib/log.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../lib/auth/rbac.ts';
import {
  ATOR_SISTEMA,
  ORIGEM_SISTEMA,
  atorDoContexto,
  registrarEvento,
} from '../lib/auditoria.ts';

import {
  filtroDaAuditoria,
  recorteDaTrilha,
  trilhaDeAuditoria,
} from '../lib/auditoria/consulta.ts';
import { CHAVES_RELATORIO, definicaoDoRelatorio } from '../lib/relatorios/catalogo.ts';
import {
  clientesDoFiltro,
  filtroDeGestao,
  montarRelatorio,
  responsaveisDoFiltro,
} from '../lib/relatorios/gestao.ts';
import { ACAO_EXPORTACAO, exportarRelatorio } from '../lib/relatorios/exportacao.ts';
import { visaoDaCarteira } from '../lib/metricas/carteira.ts';
import { visaoDaReceita } from '../lib/metricas/receita.ts';
import { visaoDaOperacao } from '../lib/metricas/operacional.ts';
import {
  NotificacaoInvalidaError,
  SemCaixaDeEntradaError,
  contarNaoLidas,
  filtroDasNotificacoes,
  marcarComoLida,
  marcarTodasComoLidas,
  minhasNotificacoes,
  notificar,
} from '../lib/notificacoes/notificacoes.ts';
import {
  ACAO_PREFERENCIA,
  preferenciasDaSessao,
  salvarPreferencias,
} from '../lib/notificacoes/preferencias.ts';
import { despacharNotificacao } from '../lib/notificacoes/envio.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const ESCRITA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA };

/**
 * Marca de cada empresa nos textos da massa. Palavra inventada, e não "Alfa" e
 * "Beta": a varredura procura a marca no JSON inteiro, e um pedaço de nome que
 * aparecesse por outro motivo (rótulo, mensagem de erro) daria falso positivo
 * ou mascararia um vazamento de verdade.
 */
const MARCA_A = 'xalfa7';
const MARCA_B = 'xbeta7';

type Massa = {
  /** Agulhas da empresa: valores que só podem aparecer em resposta dela. */
  agulhas: string[];
  /** As agulhas que a caixa de notificações mostra. */
  agulhasDaCaixa: string[];
  notificacaoFatura: string;
  notificacaoDocumento: string;
  eventoTrilha: string;
};

/**
 * Uma tentativa de envio no histórico, no estado que a produção cria.
 *
 * `ENFILEIRADO` sem `enviado_em` e sem adaptador é o que `reservar` grava antes
 * de falar com o fornecedor (`lib/notificacoes/envio.ts`), e a chave de
 * idempotência segue o mesmo formato de lá. Fabricar `ENVIADO` aqui seria
 * inventar evidência de fornecedor que nenhum caminho real produz.
 */
function semearEnvio(
  db: Banco,
  alvo: {
    id: string;
    notificacaoId: string;
    organizationId: string;
    usuario: string;
    destino: string;
  },
): void {
  db.run(
    `INSERT INTO notificacao_envios (
       id, notificacao_id, organization_id, destinatario_user_id, canal,
       destino, etiqueta, status, chave_idempotencia, criado_em, atualizado_em
     ) VALUES (?, ?, ?, ?, 'EMAIL', ?, 'notificacao.fatura.vencida', 'ENFILEIRADO', ?, ?, ?)`,
    [
      alvo.id,
      alvo.notificacaoId,
      alvo.organizationId,
      alvo.usuario,
      alvo.destino,
      `notificacao:${alvo.notificacaoId}:EMAIL`,
      AGORA,
      AGORA,
    ],
  );
}

/**
 * Massa equivalente nas duas empresas: dois avisos da Central (um com envio no
 * histórico), um evento de trilha e a empresa na carteira.
 */
function semearEmpresa(
  c: Cenario,
  organizationId: string,
  usuario: string,
  marca: string,
): Massa {
  const fatura = notificar(
    c.db,
    {
      tipo: 'fatura.vencida',
      destinatarioUserId: usuario,
      organizationId,
      titulo: `Fatura vencida ${marca}`,
      corpo: `A fatura de ${marca} venceu ontem.`,
      entidade: 'fatura',
      entidadeId: `fat_${marca}`,
      caminho: '/central/cobranca',
      chaveIdempotencia: `${marca}:fatura.vencida`,
    },
    T0,
  );

  const documento = notificar(
    c.db,
    {
      tipo: 'documento.vencido',
      destinatarioUserId: usuario,
      organizationId,
      titulo: `Documento vencido ${marca}`,
      corpo: `O contrato social de ${marca} venceu.`,
      entidade: 'documento',
      entidadeId: `doc_${marca}`,
      chaveIdempotencia: `${marca}:documento.vencido`,
    },
    T0,
  );

  const destino = `cobranca@${marca}.test`;
  semearEnvio(c.db, {
    id: `env_${marca}`,
    notificacaoId: fatura.id,
    organizationId,
    usuario,
    destino,
  });

  const evento = registrarEvento(
    c.db,
    {
      ator: { tipo: 'USUARIO', userId: 'usr_f', email: 'caio@flex.test', nome: 'Caio (Flex)' },
      origem: { area: 'PAINEL', ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (teste)' },
      organizationId,
      acao: 'proposta.aceita',
      entidade: 'proposta',
      entidadeId: `pro_${marca}`,
      campo: 'valor_mensal',
      valorAnterior: '1000.00',
      valorNovo: '1200.00',
      detalhe: { protocolo: `prt_${marca}` },
    },
    T0,
  );

  // A empresa precisa estar na carteira para aparecer no relatório e no
  // dashboard. `nome_fantasia` carrega a marca porque é o que o relatório de
  // carteira mostra na coluna "Cliente". O `status` fica como está: o gatilho
  // `trg_organizations_status_sem_atalho` (D-012) cobra a transição
  // registrada, e o relatório de carteira recorta por `cliente_desde`, não por
  // estado — fabricar `ATIVO` aqui seria inventar prova que o teste não usa.
  c.db.run(
    `UPDATE organizations
        SET cliente_desde = ?, nome_fantasia = ?, atualizado_em = ?
      WHERE id = ?`,
    ['2026-01-10T12:00:00.000Z', `Carteira ${marca}`, AGORA, organizationId],
  );

  const agulhasDaCaixa = [
    fatura.id,
    documento.id,
    `Fatura vencida ${marca}`,
    `Documento vencido ${marca}`,
    destino,
  ];

  return {
    agulhas: [
      ...agulhasDaCaixa,
      evento,
      `fat_${marca}`,
      `pro_${marca}`,
      `prt_${marca}`,
      `Carteira ${marca}`,
    ],
    agulhasDaCaixa,
    notificacaoFatura: fatura.id,
    notificacaoDocumento: documento.id,
    eventoTrilha: evento,
  };
}

/**
 * A pessoa que trabalha nas duas empresas, e por que ela é indispensável aqui.
 *
 * A caixa recorta por destinatário **e** por empresa. Com um destinatário por
 * empresa, o recorte de destinatário sozinho já isolaria tudo, e um teste feito
 * só com Ana e Bia passa mesmo com o `organization_id` arrancado do `WHERE` —
 * foi o que a mutação manual desta tarefa mostrou. Quem separa as duas guardas
 * é alguém com vínculo ativo nas duas empresas: aí, sem o filtro de empresa, a
 * sessão de Alfa passa a mostrar o aviso de Beta.
 */
type Consultor = {
  userId: string;
  ctxEmAlfa: Contexto;
  ctxEmBeta: Contexto;
  avisoEmAlfa: string;
  avisoEmBeta: string;
};

function semearConsultor(c: Cenario): Consultor {
  const userId = 'usr_c';
  c.db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Dora (nas duas)', 'dora@consultoria.test', 'h', ?, ?)`,
    [userId, AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em) VALUES
       ('mem_c_a', ?, ?, 'rol_cli_consulta', 1, ?, ?),
       ('mem_c_b', ?, ?, 'rol_cli_consulta', 0, ?, ?)`,
    [userId, c.orgA, AGORA, AGORA, userId, c.orgB, AGORA, AGORA],
  );

  const sessaoEm = (organizationId: string): Contexto => {
    const { sessao } = criarSessao(
      c.db,
      { userId, escopo: 'CLIENTE', organizationId },
      T0,
    );
    return contextoDaSessao(c.db, sessao);
  };

  const aviso = (organizationId: string, marca: string): string =>
    notificar(
      c.db,
      {
        tipo: 'chamado.respondido',
        destinatarioUserId: userId,
        organizationId,
        titulo: `Chamado respondido ${marca}`,
        corpo: `Resposta no chamado de ${marca}.`,
        entidade: 'ticket',
        entidadeId: `tkt_${marca}`,
        chaveIdempotencia: `${marca}:chamado.respondido`,
      },
      T0,
    ).id;

  const avisoEmAlfa = aviso(c.orgA, MARCA_A);
  const avisoEmBeta = aviso(c.orgB, MARCA_B);

  // O histórico de envio tem `WHERE` próprio (`enviosDasNotificacoes`), e por
  // isso ele também precisa da Dora: com um destinatário por empresa, o
  // recorte de usuário sozinho esconderia a falta do filtro de empresa.
  semearEnvio(c.db, {
    id: 'env_dora_a',
    notificacaoId: avisoEmAlfa,
    organizationId: c.orgA,
    usuario: userId,
    destino: `dora+${MARCA_A}@consultoria.test`,
  });
  semearEnvio(c.db, {
    id: 'env_dora_b',
    notificacaoId: avisoEmBeta,
    organizationId: c.orgB,
    usuario: userId,
    destino: `dora+${MARCA_B}@consultoria.test`,
  });

  return {
    userId,
    ctxEmAlfa: sessaoEm(c.orgA),
    ctxEmBeta: sessaoEm(c.orgB),
    avisoEmAlfa,
    avisoEmBeta,
  };
}

type Cena = { c: Cenario; a: Massa; b: Massa; avisoDoPainel: string };

function cena(): Cena {
  const c = cenarioDuasEmpresas();
  const a = semearEmpresa(c, c.orgA, 'usr_a', MARCA_A);
  const b = semearEmpresa(c, c.orgB, 'usr_b', MARCA_B);

  // Aviso interno da Flex, sem empresa: a caixa do Painel existe e tem o que
  // mostrar, então "a Flex não vê aviso de Central" não passa por vazio.
  const avisoDoPainel = notificar(
    c.db,
    {
      tipo: 'lead.novo',
      destinatarioUserId: 'usr_f',
      titulo: 'Novo interessado na fila',
      corpo: 'Um cadastro entrou para análise.',
      chaveIdempotencia: 'painel:lead.novo',
    },
    T0,
  ).id;

  return { c, a, b, avisoDoPainel };
}

/** Falha nomeando a agulha encontrada, e não só "não deve conter". */
function semAgulhas(resposta: unknown, agulhas: string[], onde: string): void {
  const texto = JSON.stringify(resposta);
  for (const agulha of agulhas) {
    assert.equal(
      texto.includes(agulha),
      false,
      `${onde}: vazou "${agulha}" da outra empresa`,
    );
  }
}

/** O contrário: a resposta da própria empresa tem de trazer as agulhas. */
function comAgulhas(resposta: unknown, agulhas: string[], onde: string): void {
  const texto = JSON.stringify(resposta);
  for (const agulha of agulhas) {
    assert.equal(
      texto.includes(agulha),
      true,
      `${onde}: faltou "${agulha}" da própria empresa`,
    );
  }
}

function lidaEm(db: Banco, id: string): string | null {
  return (
    db.one<{ lida_em: string | null }>('SELECT lida_em FROM notificacoes WHERE id = ?', [id])
      ?.lida_em ?? null
  );
}

/** O e-mail deste tipo está ligado na tela de preferências desta sessão? */
function emailLigado(db: Banco, ctx: Contexto, tipo: string): boolean | undefined {
  return preferenciasDaSessao(db, ctx, false)
    .grupos.flatMap((g) => g.linhas)
    .find((l) => l.tipo === tipo)
    ?.canais.find((ca) => ca.canal === 'EMAIL')?.ligado;
}

const ORIGEM_DO_PAINEL = {
  area: 'PAINEL' as const,
  ip: '203.0.113.9',
  userAgent: 'Mozilla/5.0 (teste)',
};

// ---------------------------------------------------------------------------
// 1. A leitura não mistura empresas
// ---------------------------------------------------------------------------

describe('isolamento da fase 7 · a leitura não mistura empresas', () => {
  test('a caixa de notificações de Alfa não traz nada de Beta', () => {
    const { c, a, b } = cena();

    const pagina = minhasNotificacoes(c.db, c.ctxClienteA, filtroDasNotificacoes());

    comAgulhas(pagina, a.agulhasDaCaixa, 'caixa de Alfa');
    semAgulhas(pagina, b.agulhas, 'caixa de Alfa');
    assert.equal(pagina.total, 2);
  });

  test('quem trabalha nas duas empresas vê, em cada sessão, só a caixa daquela empresa', () => {
    const { c } = cena();
    const dora = semearConsultor(c);

    const emAlfa = minhasNotificacoes(c.db, dora.ctxEmAlfa, filtroDasNotificacoes());
    const emBeta = minhasNotificacoes(c.db, dora.ctxEmBeta, filtroDasNotificacoes());

    // A linha da caixa não expõe `entidadeId`, então a agulha é o título.
    const tituloEmAlfa = `Chamado respondido ${MARCA_A}`;
    const tituloEmBeta = `Chamado respondido ${MARCA_B}`;

    // O endereço do envio entra nas agulhas: é o histórico, que tem recorte
    // próprio, e é a mesma pessoa nos dois lados.
    const envioEmAlfa = `dora+${MARCA_A}@consultoria.test`;
    const envioEmBeta = `dora+${MARCA_B}@consultoria.test`;

    comAgulhas(emAlfa, [dora.avisoEmAlfa, tituloEmAlfa, envioEmAlfa], 'caixa de Dora em Alfa');
    semAgulhas(emAlfa, [dora.avisoEmBeta, tituloEmBeta, envioEmBeta], 'caixa de Dora em Alfa');
    comAgulhas(emBeta, [dora.avisoEmBeta, tituloEmBeta, envioEmBeta], 'caixa de Dora em Beta');
    semAgulhas(emBeta, [dora.avisoEmAlfa, tituloEmAlfa, envioEmAlfa], 'caixa de Dora em Beta');

    assert.equal(emAlfa.total, 1);
    assert.equal(emBeta.total, 1);
    assert.equal(contarNaoLidas(c.db, dora.ctxEmAlfa), 1);
  });

  test('o histórico de envio vai junto do aviso, e não escapa pelo canal', () => {
    const { c, a, b } = cena();

    const deAlfa = minhasNotificacoes(c.db, c.ctxClienteA, filtroDasNotificacoes());
    const deBeta = minhasNotificacoes(c.db, c.ctxClienteB, filtroDasNotificacoes());

    comAgulhas(deAlfa, [`cobranca@${MARCA_A}.test`], 'histórico de Alfa');
    semAgulhas(deAlfa, [`cobranca@${MARCA_B}.test`], 'histórico de Alfa');
    comAgulhas(deBeta, [`cobranca@${MARCA_B}.test`, b.notificacaoFatura], 'histórico de Beta');
    semAgulhas(deBeta, a.agulhas, 'histórico de Beta');
  });

  test('o histórico recorta por empresa mesmo com a cópia da empresa divergindo', () => {
    const { c, a } = cena();

    // `notificacao_envios.organization_id` é cópia da notificação, e o
    // histórico filtra por ele **além** dos ids da página (D-407). Esta é a
    // única massa que exercita esse filtro: um envio pendurado num aviso de
    // Alfa carregando a empresa de Beta, que é o defeito de cópia contra o qual
    // a cláusula existe. Sem ela, o endereço apareceria na caixa de Alfa.
    semearEnvio(c.db, {
      id: 'env_copia_errada',
      notificacaoId: a.notificacaoDocumento,
      organizationId: c.orgB,
      usuario: 'usr_a',
      destino: 'copia-errada@xbeta7.test',
    });

    const deAlfa = minhasNotificacoes(c.db, c.ctxClienteA, filtroDasNotificacoes());

    semAgulhas(deAlfa, ['copia-errada@xbeta7.test'], 'histórico de Alfa');
  });

  test('o contador do sino conta só a caixa da própria sessão', () => {
    const { c } = cena();

    assert.equal(contarNaoLidas(c.db, c.ctxClienteA), 2);
    assert.equal(contarNaoLidas(c.db, c.ctxClienteB), 2);
    // A Flex tem só o aviso interno: os quatro da Central não são dela.
    assert.equal(contarNaoLidas(c.db, c.ctxFlex), 1);
  });

  test('a caixa do Painel não enxerga aviso de Central de nenhuma empresa', () => {
    const { c, a, b, avisoDoPainel } = cena();

    const pagina = minhasNotificacoes(c.db, c.ctxFlex, filtroDasNotificacoes());

    comAgulhas(pagina, [avisoDoPainel], 'caixa do Painel');
    semAgulhas(pagina, a.agulhasDaCaixa, 'caixa do Painel');
    semAgulhas(pagina, b.agulhasDaCaixa, 'caixa do Painel');
    assert.equal(pagina.total, 1);
  });

  test('a trilha filtrada por Alfa não traz evento de Beta', () => {
    const { c, a, b } = cena();

    const pagina = trilhaDeAuditoria(c.db, c.ctxFlex, filtroDaAuditoria({ cliente: c.orgA }));

    comAgulhas(pagina, [a.eventoTrilha, `pro_${MARCA_A}`], 'trilha de Alfa');
    semAgulhas(pagina, [b.eventoTrilha, `pro_${MARCA_B}`, `prt_${MARCA_B}`], 'trilha de Alfa');
  });

  test('o relatório filtrado por Alfa não traz linha de Beta', () => {
    const { c } = cena();

    const montado = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtroDeGestao({ relatorio: 'carteira', cliente: c.orgA }),
      T0,
    );

    comAgulhas(montado, [`Carteira ${MARCA_A}`], 'relatório de carteira');
    semAgulhas(montado, [`Carteira ${MARCA_B}`], 'relatório de carteira');
    assert.equal(montado.linhas.length, 1);

    // `rentabilidade` é o outro relatório que a massa faz devolver linha, e
    // passa por outro `SELECT`: o filtro tem de recortar nele também.
    const rentabilidade = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtroDeGestao({ relatorio: 'rentabilidade', cliente: c.orgB }),
      T0,
    );
    comAgulhas(rentabilidade, [`Carteira ${MARCA_B}`], 'relatório de rentabilidade');
    semAgulhas(rentabilidade, [`Carteira ${MARCA_A}`], 'relatório de rentabilidade');
  });

  test('a lista de clientes do filtro é da carteira da Flex, e o cliente não a alcança', () => {
    const { c } = cena();

    assert.equal(clientesDoFiltro(c.db, c.ctxFlex).length, 2);

    assert.throws(() => clientesDoFiltro(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => responsaveisDoFiltro(c.db, c.ctxClienteA), EscopoIncorretoError);
  });
});

// ---------------------------------------------------------------------------
// 2. Id ou parâmetro da outra empresa não alcança o alvo
// ---------------------------------------------------------------------------

describe('isolamento da fase 7 · o id da outra empresa não alcança', () => {
  test('o recorte da trilha para o cliente vem da sessão, e ignora o `?cliente=`', () => {
    const { c } = cena();

    const recorte = recorteDaTrilha(c.ctxClienteA, filtroDaAuditoria({ cliente: c.orgB }));

    assert.ok(recorte.sql.includes('organization_id = ?'));
    assert.ok(recorte.parametros.includes(c.orgA));
    assert.equal(recorte.parametros.includes(c.orgB), false);
  });

  test('marcar como lida uma notificação de Beta não a toca', () => {
    const { c, b } = cena();

    const mexeu = marcarComoLida(c.db, c.ctxClienteA, b.notificacaoFatura, T0);

    assert.equal(mexeu, false);
    assert.equal(lidaEm(c.db, b.notificacaoFatura), null);
  });

  test('marcar todas como lidas para Alfa deixa as de Beta não lidas', () => {
    const { c, a, b } = cena();

    const quantas = marcarTodasComoLidas(c.db, c.ctxClienteA, T0);

    assert.equal(quantas, 2);
    assert.ok(lidaEm(c.db, a.notificacaoFatura));
    assert.equal(lidaEm(c.db, b.notificacaoFatura), null);
    assert.equal(lidaEm(c.db, b.notificacaoDocumento), null);
    assert.equal(contarNaoLidas(c.db, c.ctxClienteB), 2);
  });

  test('despachar o aviso de Beta dizendo a empresa de Alfa não manda nada', async () => {
    const { c, b } = cena();

    const despacho = await despacharNotificacao(
      c.db,
      { id: b.notificacaoFatura, organizationId: c.orgA },
      T0,
    );

    assert.equal(despacho.porCanal.EMAIL, 'sem_destino');
    assert.equal(despacho.porCanal.WHATSAPP, 'sem_destino');
    // Efeito no banco: só o envio semeado continua lá, nenhum novo nasceu.
    const envios = c.db.query<{ id: string }>(
      'SELECT id FROM notificacao_envios WHERE notificacao_id = ?',
      [b.notificacaoFatura],
    );
    assert.deepEqual(
      envios.map((e) => e.id),
      [`env_${MARCA_B}`],
    );
  });

  test('na sessão de Alfa, Dora não marca como lido o aviso que recebeu em Beta', () => {
    const { c } = cena();
    const dora = semearConsultor(c);

    assert.equal(marcarComoLida(c.db, dora.ctxEmAlfa, dora.avisoEmBeta, T0), false);
    assert.equal(lidaEm(c.db, dora.avisoEmBeta), null);

    const quantas = marcarTodasComoLidas(c.db, dora.ctxEmAlfa, T0);
    assert.equal(quantas, 1);
    assert.ok(lidaEm(c.db, dora.avisoEmAlfa));
    assert.equal(lidaEm(c.db, dora.avisoEmBeta), null);
  });

  test('a preferência de uma pessoa não mexe na de outra, e a trilha fica na empresa da sessão', () => {
    const { c } = cena();
    const dora = semearConsultor(c);

    salvarPreferencias(
      c.db,
      dora.ctxEmAlfa,
      [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
      { ator: atorDoContexto(c.db, dora.ctxEmAlfa), origem: { area: 'CENTRAL' } },
      T0,
    );

    // Ana, de Alfa, não foi tocada: a escolha é da pessoa, não da empresa.
    assert.deepEqual(
      c.db.query<{ tipo: string }>(
        'SELECT tipo FROM notificacao_preferencias WHERE user_id = ?',
        ['usr_a'],
      ),
      [],
    );
    assert.equal(emailLigado(c.db, c.ctxClienteA, 'pagamento.confirmado'), true);

    // E a Dora leva a própria escolha para as duas sessões (D-407): a tabela
    // não tem empresa de propósito, porque o canal é o e-mail dela.
    assert.equal(emailLigado(c.db, dora.ctxEmAlfa, 'pagamento.confirmado'), false);
    assert.equal(emailLigado(c.db, dora.ctxEmBeta, 'pagamento.confirmado'), false);

    // O que tem empresa é a trilha, e ela fica na empresa da sessão que mexeu:
    // a alteração feita em Alfa não aparece no recorte de Beta.
    const empresas = c.db
      .query<{ organization_id: string | null }>(
        'SELECT organization_id FROM audit_log WHERE acao = ? AND entidade_id = ?',
        [ACAO_PREFERENCIA, dora.userId],
      )
      .map((e) => e.organization_id);
    assert.deepEqual(empresas, [c.orgA]);
  });
});

// ---------------------------------------------------------------------------
// 3. A recusa não revela a existência
// ---------------------------------------------------------------------------

describe('isolamento da fase 7 · a recusa não revela a existência', () => {
  test('notificação de Beta e id inventado têm a mesma resposta', () => {
    const { c, b } = cena();

    assert.equal(marcarComoLida(c.db, c.ctxClienteA, b.notificacaoFatura, T0), false);
    assert.equal(marcarComoLida(c.db, c.ctxClienteA, 'not_inventada', T0), false);
  });

  test('o cliente recebe a mesma recusa pedindo Beta, a própria empresa ou uma inventada', () => {
    const { c } = cena();

    const recusas = [c.orgB, c.orgA, 'org_inventada'].map((cliente) => {
      try {
        montarRelatorio(
          c.db,
          c.ctxClienteA,
          filtroDeGestao({ relatorio: 'carteira', cliente }),
          T0,
        );
        return 'passou';
      } catch (erro) {
        return `${(erro as Error).constructor.name}: ${(erro as Error).message}`;
      }
    });

    assert.equal(recusas[0]?.startsWith('EscopoIncorretoError'), true);
    assert.equal(recusas[1], recusas[0]);
    assert.equal(recusas[2], recusas[0]);
  });

  test('a trilha recusa o cliente do mesmo jeito, qualquer `?cliente=` que ele mande', () => {
    const { c } = cena();

    const recusas = [c.orgB, c.orgA, 'org_inventada'].map((cliente) => {
      try {
        trilhaDeAuditoria(c.db, c.ctxClienteA, filtroDaAuditoria({ cliente }));
        return 'passou';
      } catch (erro) {
        return `${(erro as Error).constructor.name}: ${(erro as Error).message}`;
      }
    });

    assert.equal(recusas[0]?.startsWith('PermissaoNegadaError'), true);
    assert.equal(recusas[1], recusas[0]);
    assert.equal(recusas[2], recusas[0]);
  });
});

// ---------------------------------------------------------------------------
// 4. A sessão não troca de lado
// ---------------------------------------------------------------------------

describe('isolamento da fase 7 · a sessão não troca de lado', () => {
  test('nenhum dos oito relatórios abre para sessão de cliente', () => {
    const { c } = cena();

    for (const chave of CHAVES_RELATORIO) {
      assert.throws(
        () => montarRelatorio(c.db, c.ctxClienteA, filtroDeGestao({ relatorio: chave }), T0),
        EscopoIncorretoError,
        `o relatório ${chave} abriu para o cliente`,
      );
    }
  });

  test('a exportação recusa o cliente e não deixa rastro de exportação', () => {
    const { c } = cena();

    assert.throws(
      () =>
        exportarRelatorio(
          c.db,
          c.ctxClienteA,
          filtroDeGestao({ relatorio: 'carteira' }),
          'csv',
          { ator: atorDoContexto(c.db, c.ctxClienteA), origem: { area: 'CENTRAL' } },
          T0,
        ),
      EscopoIncorretoError,
    );

    const eventos = c.db.query<{ id: string }>('SELECT id FROM audit_log WHERE acao = ?', [
      ACAO_EXPORTACAO,
    ]);
    assert.deepEqual(eventos, []);
  });

  test('as três visões do dashboard executivo recusam sessão de cliente', () => {
    const { c } = cena();

    assert.throws(() => visaoDaCarteira(c.db, c.ctxClienteA, T0), EscopoIncorretoError);
    assert.throws(() => visaoDaReceita(c.db, c.ctxClienteA, T0), EscopoIncorretoError);
    assert.throws(() => visaoDaOperacao(c.db, c.ctxClienteA, T0), EscopoIncorretoError);
  });

  test('a guarda é da própria função: papel da Flex sem a permissão não passa', () => {
    const { c } = cena();
    const suporte = ctxComPapel(c.db, 'SUPORTE');

    assert.throws(
      () => trilhaDeAuditoria(c.db, suporte, filtroDaAuditoria()),
      PermissaoNegadaError,
    );
    assert.throws(() => visaoDaCarteira(c.db, suporte, T0), PermissaoNegadaError);
    assert.throws(
      () => montarRelatorio(c.db, suporte, filtroDeGestao({ relatorio: 'carteira' }), T0),
      PermissaoNegadaError,
    );
    assert.throws(() => clientesDoFiltro(c.db, suporte), PermissaoNegadaError);
  });

  test('sessão sem vínculo não tem caixa de entrada nem preferência', () => {
    const { c } = cena();

    assert.throws(() => contarNaoLidas(c.db, c.ctxSemVinculo), SemCaixaDeEntradaError);
    assert.throws(
      () => minhasNotificacoes(c.db, c.ctxSemVinculo, filtroDasNotificacoes()),
      SemCaixaDeEntradaError,
    );
    assert.throws(() => marcarTodasComoLidas(c.db, c.ctxSemVinculo, T0), SemCaixaDeEntradaError);
    assert.throws(
      () => preferenciasDaSessao(c.db, c.ctxSemVinculo, false),
      SemCaixaDeEntradaError,
    );
    assert.throws(
      () =>
        salvarPreferencias(
          c.db,
          c.ctxSemVinculo,
          [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
          ESCRITA,
          T0,
        ),
      SemCaixaDeEntradaError,
    );
    // Efeito no banco: a escolha recusada não ficou gravada.
    assert.deepEqual(
      c.db.query<{ tipo: string }>(
        'SELECT tipo FROM notificacao_preferencias WHERE user_id = ?',
        [c.ctxSemVinculo.userId],
      ),
      [],
    );
  });

  test('o aviso da empresa de Alfa não é entregue a quem é de Beta', () => {
    const { c } = cena();

    assert.throws(
      () =>
        notificar(
          c.db,
          {
            tipo: 'fatura.vencida',
            destinatarioUserId: 'usr_b',
            organizationId: c.orgA,
            titulo: 'Fatura vencida',
            corpo: 'Aviso de Alfa na caixa de quem é de Beta.',
            chaveIdempotencia: 'cruzado:1',
          },
          T0,
        ),
      NotificacaoInvalidaError,
    );

    const daBeta = c.db.query<{ id: string }>(
      'SELECT id FROM notificacoes WHERE destinatario_user_id = ? AND organization_id = ?',
      ['usr_b', c.orgA],
    );
    assert.deepEqual(daBeta, []);
  });

  test('aviso da Central exige empresa, e aviso do Painel a proíbe', () => {
    const { c } = cena();
    const antes = c.db.query<{ id: string }>('SELECT id FROM notificacoes').length;

    assert.throws(
      () =>
        notificar(
          c.db,
          {
            tipo: 'fatura.vencida',
            destinatarioUserId: 'usr_a',
            titulo: 'Sem empresa',
            corpo: 'Aviso da Central sem empresa.',
          },
          T0,
        ),
      NotificacaoInvalidaError,
    );

    assert.throws(
      () =>
        notificar(
          c.db,
          {
            tipo: 'lead.novo',
            destinatarioUserId: 'usr_f',
            organizationId: c.orgA,
            titulo: 'Com empresa',
            corpo: 'Aviso do Painel com empresa.',
          },
          T0,
        ),
      NotificacaoInvalidaError,
    );

    // Efeito no banco: nenhuma das duas recusas deixou linha para trás.
    assert.equal(c.db.query<{ id: string }>('SELECT id FROM notificacoes').length, antes);
  });
});

// ---------------------------------------------------------------------------
// 5. Controle: com a sessão certa e o alvo próprio, alcança
// ---------------------------------------------------------------------------

describe('isolamento da fase 7 · controle', () => {
  test('o cliente lê e marca a própria notificação', () => {
    const { c, a } = cena();

    const mexeu = marcarComoLida(c.db, c.ctxClienteA, a.notificacaoFatura, T0);

    assert.equal(mexeu, true);
    assert.ok(lidaEm(c.db, a.notificacaoFatura));
    assert.equal(contarNaoLidas(c.db, c.ctxClienteA), 1);
  });

  test('a Flex monta os oito relatórios e vê as duas empresas sem filtro', () => {
    const { c } = cena();

    for (const chave of CHAVES_RELATORIO) {
      const montado = montarRelatorio(c.db, c.ctxFlex, filtroDeGestao({ relatorio: chave }), T0);
      assert.equal(montado.definicao.chave, chave);
      assert.ok(montado.colunas.length > 0, `o relatório ${chave} veio sem coluna`);
    }

    const carteira = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtroDeGestao({ relatorio: 'carteira' }),
      T0,
    );
    comAgulhas(carteira, [`Carteira ${MARCA_A}`, `Carteira ${MARCA_B}`], 'carteira sem filtro');
  });

  test('a Flex exporta e a trilha guarda quem levou o quê', () => {
    const { c } = cena();

    const exportacao = exportarRelatorio(
      c.db,
      c.ctxFlex,
      filtroDeGestao({ relatorio: 'carteira', cliente: c.orgA }),
      'csv',
      { ator: atorDoContexto(c.db, c.ctxFlex), origem: ORIGEM_DO_PAINEL },
      T0,
    );

    assert.ok(exportacao.bytes.length > 0);
    const evento = c.db.one<{ ator_user_id: string; organization_id: string | null }>(
      'SELECT ator_user_id, organization_id FROM audit_log WHERE acao = ?',
      [ACAO_EXPORTACAO],
    );
    assert.equal(evento?.ator_user_id, 'usr_f');
    assert.equal(evento?.organization_id, c.orgA);
  });

  test('a Flex lê a trilha das duas empresas e as três visões do dashboard', () => {
    const { c, a, b } = cena();

    const trilha = trilhaDeAuditoria(c.db, c.ctxFlex, filtroDaAuditoria());
    comAgulhas(trilha, [a.eventoTrilha, b.eventoTrilha], 'trilha sem filtro');

    assert.ok(visaoDaCarteira(c.db, c.ctxFlex, T0));
    assert.ok(visaoDaReceita(c.db, c.ctxFlex, T0));
    assert.ok(visaoDaOperacao(c.db, c.ctxFlex, T0));
    assert.ok(definicaoDoRelatorio('carteira'));
  });
});
