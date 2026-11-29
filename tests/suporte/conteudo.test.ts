/**
 * Base de conhecimento, perguntas frequentes e comunicados (seções 5.8 e 6.8;
 * tarefa 6.14).
 *
 * O que este arquivo protege, na ordem em que o estrago seria maior:
 *
 *  1. **rascunho não é publicação.** Texto pela metade aparecendo na Central é
 *     o cliente lendo um aviso que a equipe ainda estava escrevendo;
 *  2. **público-alvo é isolamento.** Comunicado dirigido à Alfa não pode
 *     aparecer na Beta — nem na lista, nem pelo id direto;
 *  3. **vigência decide sozinha.** Programado ainda não é alerta, encerrado não
 *     é alerta nenhum, e nada disso depende de alguém lembrar de recolher;
 *  4. **conteúdo é dado.** Endereço de vídeo que não seja `https` não vira
 *     link, nem quando a linha foi escrita por fora da aplicação;
 *  5. **a trilha entra na mesma transação** de cada gravação.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ajudaDaCentral,
  comunicadosDoPainel,
  conhecimentoDoPainel,
  definirPublicacaoDeComunicado,
  definirPublicacaoDeVerbete,
  filtroDaAjuda,
  salvarComunicado,
  salvarVerbete,
  urlDaAjuda,
  verbeteDaCentral,
  ACAO_CONTEUDO,
  ENTIDADE_COMUNICADO,
  ENTIDADE_VERBETE,
} from '../../lib/suporte/conteudo.ts';
import type { Escrita } from '../../lib/suporte/chamado-tipos.ts';
import { PermissaoNegadaError, EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';

const ESCRITA: Escrita = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA };

/** `T0` é 25/11/2026 ao meio-dia UTC (9h de Brasília). */
const HOJE = '2026-11-25';
const AMANHA = '2026-11-26';
const ONTEM = '2026-11-24';
const SEMANA_PASSADA = '2026-11-18';

const COMUNICADO = {
  tipo: 'MANUTENCAO',
  titulo: 'Janela de manutenção no fim de semana',
  corpo: 'O sistema fica indisponível das 2h às 5h de domingo para troca de servidor.',
  vigenciaInicio: HOJE,
  vigenciaFim: '',
  publico: 'geral',
};

const VERBETE = {
  tipo: 'FAQ',
  categoria: 'Faturamento',
  titulo: 'Onde encontro a nota fiscal do mês?',
  corpo: 'Na Central, em Pagamentos: cada fatura paga traz o link da nota ao lado do recibo.',
  videoUrl: '',
  ordem: '10',
  publico: 'geral',
};

let cenario: Cenario;

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
});

afterEach(() => {
  cenario.db.close();
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

function criarComunicado(extra: Partial<typeof COMUNICADO> = {}) {
  const resultado = salvarComunicado(
    cenario.db,
    cenario.ctxFlex,
    { ...COMUNICADO, ...extra },
    ESCRITA,
    T0,
  );
  assert.equal(resultado.ok, true, 'a gravação devia ter sido aceita');
  if (!resultado.ok) throw new Error('inalcançável');
  return resultado;
}

function criarVerbete(extra: Partial<typeof VERBETE> = {}) {
  const resultado = salvarVerbete(
    cenario.db,
    cenario.ctxFlex,
    { ...VERBETE, ...extra },
    ESCRITA,
    T0,
  );
  assert.equal(resultado.ok, true, 'a gravação devia ter sido aceita');
  if (!resultado.ok) throw new Error('inalcançável');
  return resultado;
}

function publicarComunicado(id: string) {
  const r = definirPublicacaoDeComunicado(
    cenario.db,
    cenario.ctxFlex,
    { id, publicar: true },
    ESCRITA,
    T0,
  );
  assert.equal(r.ok, true);
  return r;
}

function publicarVerbete(id: string) {
  const r = definirPublicacaoDeVerbete(
    cenario.db,
    cenario.ctxFlex,
    { id, publicar: true },
    ESCRITA,
    T0,
  );
  assert.equal(r.ok, true);
  return r;
}

const SEM_FILTRO = { busca: '', categoria: null } as const;

// ---------------------------------------------------------------------------
// Publicação: o que a Central vê
// ---------------------------------------------------------------------------

describe('comunicado na Central', () => {
  it('só aparece depois de publicado: o rascunho não existe para o cliente', () => {
    const { id } = criarComunicado();

    const antes = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(antes.comunicadosAtivos.length, 0, 'rascunho não podia estar na Central');
    assert.equal(antes.comunicadosProgramados.length, 0);

    publicarComunicado(id);

    const depois = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(depois.comunicadosAtivos.length, 1);
    assert.equal(depois.comunicadosAtivos[0]?.titulo, COMUNICADO.titulo);
  });

  it('recolhido sai da Central na hora', () => {
    const { id } = criarComunicado();
    publicarComunicado(id);

    const recolhido = definirPublicacaoDeComunicado(
      cenario.db,
      cenario.ctxFlex,
      { id, publicar: false },
      ESCRITA,
      T0,
    );
    assert.equal(recolhido.ok, true);

    const depois = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(depois.comunicadosAtivos.length, 0);
  });

  it('programado aparece em separado, e encerrado não aparece', () => {
    const futuro = criarComunicado({
      titulo: 'Atualização da versão 2.4',
      tipo: 'ATUALIZACAO',
      vigenciaInicio: AMANHA,
    });
    const vencido = criarComunicado({
      titulo: 'Indisponibilidade da semana passada',
      tipo: 'INDISPONIBILIDADE',
      vigenciaInicio: SEMANA_PASSADA,
      vigenciaFim: ONTEM,
    });
    publicarComunicado(futuro.id);
    publicarComunicado(vencido.id);

    const visto = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(visto.comunicadosAtivos.length, 0, 'nada começou nem segue vigente');
    assert.equal(visto.comunicadosProgramados.length, 1);
    assert.equal(visto.comunicadosProgramados[0]?.titulo, 'Atualização da versão 2.4');
    assert.ok(
      !visto.comunicadosProgramados.some((c) => c.titulo.includes('semana passada')),
      'comunicado encerrado não podia aparecer',
    );
  });

  it('a vigência que termina hoje ainda vale hoje', () => {
    const { id } = criarComunicado({ vigenciaInicio: ONTEM, vigenciaFim: HOJE });
    publicarComunicado(id);

    const visto = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(visto.comunicadosAtivos.length, 1, 'o fim do dia de hoje ainda não passou');
  });

  it('o período sai em texto de Brasília, no dia que a pessoa escolheu', () => {
    const { id } = criarComunicado({ vigenciaInicio: HOJE, vigenciaFim: AMANHA });
    publicarComunicado(id);

    const visto = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(visto.comunicadosAtivos[0]?.periodo, 'De 25/11/2026 a 26/11/2026');
  });

  it('sem fim de vigência, o período diz "a partir de"', () => {
    const { id } = criarComunicado();
    publicarComunicado(id);
    const visto = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(visto.comunicadosAtivos[0]?.periodo, 'A partir de 25/11/2026');
  });
});

// ---------------------------------------------------------------------------
// Público-alvo: isolamento entre empresas
// ---------------------------------------------------------------------------

describe('público-alvo', () => {
  it('comunicado de uma empresa não aparece na outra; o geral aparece nas duas', () => {
    const geral = criarComunicado({ titulo: 'Aviso para todos' });
    const soAlfa = criarComunicado({ titulo: 'Aviso só da Alfa', publico: cenario.orgA });
    publicarComunicado(geral.id);
    publicarComunicado(soAlfa.id);

    const alfa = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    const beta = ajudaDaCentral(cenario.db, cenario.ctxClienteB, SEM_FILTRO, T0);

    assert.deepEqual(
      alfa.comunicadosAtivos.map((c) => c.titulo).sort(),
      ['Aviso para todos', 'Aviso só da Alfa'],
    );
    assert.deepEqual(beta.comunicadosAtivos.map((c) => c.titulo), ['Aviso para todos']);
  });

  it('a Central marca o comunicado dirigido só à própria empresa', () => {
    const { id } = criarComunicado({ publico: cenario.orgA });
    publicarComunicado(id);

    const alfa = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(alfa.comunicadosAtivos[0]?.soParaEstaEmpresa, true);
  });

  it('verbete de outra empresa não aparece na lista nem abre pelo id direto', () => {
    const { id } = criarVerbete({ titulo: 'Rotina exclusiva da Alfa', publico: cenario.orgA });
    publicarVerbete(id);

    const beta = ajudaDaCentral(cenario.db, cenario.ctxClienteB, SEM_FILTRO, T0);
    assert.equal(beta.verbetes.length, 0);
    assert.equal(beta.totalPublicado, 0);
    assert.equal(verbeteDaCentral(cenario.db, cenario.ctxClienteB, id), null);
    assert.ok(verbeteDaCentral(cenario.db, cenario.ctxClienteA, id), 'a dona devia ver o verbete');
  });

  it('público-alvo inexistente é recusado por campo', () => {
    const recusa = salvarComunicado(
      cenario.db,
      cenario.ctxFlex,
      { ...COMUNICADO, publico: 'org_que_nao_existe' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'invalido');
    assert.ok(recusa.campos?.publico);
  });
});

// ---------------------------------------------------------------------------
// Base de conhecimento: rascunho, busca e detalhe
// ---------------------------------------------------------------------------

describe('base de conhecimento na Central', () => {
  it('rascunho não aparece na lista nem abre pelo id direto', () => {
    const { id } = criarVerbete();

    const visto = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.equal(visto.verbetes.length, 0);
    assert.equal(visto.totalPublicado, 0);
    assert.equal(verbeteDaCentral(cenario.db, cenario.ctxClienteA, id), null);

    publicarVerbete(id);
    assert.equal(ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0).verbetes.length, 1);
    assert.ok(verbeteDaCentral(cenario.db, cenario.ctxClienteA, id));
  });

  it('a busca acha por título e por categoria, sem depender de acento ou de caixa', () => {
    const a = criarVerbete({ titulo: 'Como emitir a segunda via', categoria: 'Faturamento' });
    const b = criarVerbete({
      titulo: 'Erro ao dar lance',
      categoria: 'Operação do leilão',
      ordem: '1',
    });
    publicarVerbete(a.id);
    publicarVerbete(b.id);

    const porTitulo = ajudaDaCentral(
      cenario.db,
      cenario.ctxClienteA,
      { busca: 'SEGUNDA VIA', categoria: null },
      T0,
    );
    assert.deepEqual(porTitulo.verbetes.map((v) => v.id), [a.id]);
    assert.equal(porTitulo.totalPublicado, 2, 'o total ignora a busca, de propósito');

    const porCategoriaSemAcento = ajudaDaCentral(
      cenario.db,
      cenario.ctxClienteA,
      { busca: 'operacao', categoria: null },
      T0,
    );
    assert.deepEqual(porCategoriaSemAcento.verbetes.map((v) => v.id), [b.id]);

    const nada = ajudaDaCentral(
      cenario.db,
      cenario.ctxClienteA,
      { busca: 'contrato social', categoria: null },
      T0,
    );
    assert.equal(nada.verbetes.length, 0);
    assert.equal(nada.totalPublicado, 2, 'busca sem resultado não é base vazia');
  });

  it('o filtro por categoria recorta, e as categorias saem ordenadas', () => {
    const a = criarVerbete({ categoria: 'Faturamento', titulo: 'Nota fiscal' });
    const b = criarVerbete({ categoria: 'Acesso', titulo: 'Esqueci a senha' });
    publicarVerbete(a.id);
    publicarVerbete(b.id);

    const visto = ajudaDaCentral(
      cenario.db,
      cenario.ctxClienteA,
      { busca: '', categoria: 'Acesso' },
      T0,
    );
    assert.deepEqual(visto.verbetes.map((v) => v.titulo), ['Esqueci a senha']);
    assert.deepEqual(visto.categorias, ['Acesso', 'Faturamento']);
  });

  it('a ordem dentro da categoria vem da coluna `ordem`, e depois do título', () => {
    const primeiro = criarVerbete({ categoria: 'Acesso', titulo: 'Zebra', ordem: '1' });
    const segundo = criarVerbete({ categoria: 'Acesso', titulo: 'Abelha', ordem: '2' });
    // Os dois últimos empatam em `ordem`: é o título que os separa.
    const empateB = criarVerbete({ categoria: 'Acesso', titulo: 'Yak', ordem: '3' });
    const empateA = criarVerbete({ categoria: 'Acesso', titulo: 'Baleia', ordem: '3' });
    for (const v of [primeiro, segundo, empateB, empateA]) publicarVerbete(v.id);

    const visto = ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0);
    assert.deepEqual(visto.verbetes.map((v) => v.titulo), ['Zebra', 'Abelha', 'Baleia', 'Yak']);
  });
});

// ---------------------------------------------------------------------------
// Conteúdo é dado, não marcação
// ---------------------------------------------------------------------------

describe('endereço de vídeo', () => {
  it('recusa o que não é https, inclusive `javascript:`', () => {
    for (const endereco of ['javascript:alert(1)', 'http://video.test/a', 'data:text/html,x']) {
      const recusa = salvarVerbete(
        cenario.db,
        cenario.ctxFlex,
        { ...VERBETE, tipo: 'VIDEO', videoUrl: endereco },
        ESCRITA,
        T0,
      );
      assert.equal(recusa.ok, false, `${endereco} não podia ser aceito`);
      if (recusa.ok) throw new Error('inalcançável');
      assert.ok(recusa.campos?.videoUrl);
    }
  });

  it('recusa endereço de vídeo em verbete que não é vídeo', () => {
    const recusa = salvarVerbete(
      cenario.db,
      cenario.ctxFlex,
      { ...VERBETE, tipo: 'ARTIGO', videoUrl: 'https://video.test/a' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
  });

  it('linha escrita por fora com endereço perigoso não vira link na leitura', () => {
    const { id } = criarVerbete({ tipo: 'VIDEO', videoUrl: 'https://video.test/ok' });
    publicarVerbete(id);

    // A gravação recusa; a leitura não pode confiar nisso. Linha adulterada por
    // fora da aplicação (script de migração, acesso direto ao banco) ainda
    // chegaria à tela como `href`.
    cenario.db.run('UPDATE base_conhecimento SET video_url = ? WHERE id = ?', [
      'javascript:alert(1)',
      id,
    ]);

    const lido = verbeteDaCentral(cenario.db, cenario.ctxClienteA, id);
    assert.equal(lido?.videoUrl, null, 'endereço não-https não podia virar link');
  });

  it('nenhum componente de ajuda injeta HTML cru', async () => {
    const { readFile } = await import('node:fs/promises');
    const arquivos = [
      'components/central/AjudaConteudo.tsx',
      'components/painel/SuporteComunicados.tsx',
      'components/painel/SuporteConhecimento.tsx',
      'app/central/ajuda/[id]/page.tsx',
      'app/central/ajuda/page.tsx',
      'app/central/ajuda/moldura.tsx',
      'app/admin/suporte/comunicados/page.tsx',
      'app/admin/suporte/conhecimento/page.tsx',
      'components/painel/SuporteAbas.tsx',
    ];
    for (const arquivo of arquivos) {
      const fonte = await readFile(arquivo, 'utf8');
      // A busca é pelo **uso** (`dangerouslySetInnerHTML={...}` e o `__html`
      // que ele exige), e não pela palavra: os comentários destes arquivos
      // citam a propriedade justamente para dizer por que ela não está lá.
      assert.ok(
        !/dangerouslySetInnerHTML\s*=/.test(fonte) && !fonte.includes('__html'),
        `${arquivo} não pode interpretar o conteúdo como HTML`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

describe('validação', () => {
  it('recusa campo faltando ou fora do vocabulário, por campo', () => {
    const recusa = salvarComunicado(
      cenario.db,
      cenario.ctxFlex,
      { tipo: 'FOFOCA', titulo: 'oi', corpo: 'curto', vigenciaInicio: '', vigenciaFim: '', publico: 'geral' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'invalido');
    assert.ok(recusa.campos?.tipo);
    assert.ok(recusa.campos?.titulo);
    assert.ok(recusa.campos?.corpo);
    assert.ok(recusa.campos?.vigenciaInicio);
  });

  it('recusa dia impossível e fim antes do início', () => {
    const impossivel = salvarComunicado(
      cenario.db,
      cenario.ctxFlex,
      { ...COMUNICADO, vigenciaInicio: '2026-02-31' },
      ESCRITA,
      T0,
    );
    assert.equal(impossivel.ok, false);

    const invertido = salvarComunicado(
      cenario.db,
      cenario.ctxFlex,
      { ...COMUNICADO, vigenciaInicio: AMANHA, vigenciaFim: ONTEM },
      ESCRITA,
      T0,
    );
    assert.equal(invertido.ok, false);
    if (invertido.ok) throw new Error('inalcançável');
    assert.ok(invertido.campos?.vigenciaFim);
  });

  it('recusa ordem que não é número', () => {
    const recusa = salvarVerbete(
      cenario.db,
      cenario.ctxFlex,
      { ...VERBETE, ordem: 'primeiro' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.ok(recusa.campos?.ordem);
  });

  it('o filtro da URL ignora o que não cabe, e a URL omite o padrão', () => {
    const filtro = filtroDaAjuda({ busca: ['  nota   fiscal  '], categoria: '' });
    assert.deepEqual(filtro, { busca: 'nota fiscal', categoria: null });
    assert.equal(urlDaAjuda(filtro), '/central/ajuda?busca=nota+fiscal');
    assert.equal(urlDaAjuda({ busca: '', categoria: null }), '/central/ajuda');
  });
});

// ---------------------------------------------------------------------------
// Painel: leitura
// ---------------------------------------------------------------------------

describe('Painel', () => {
  it('a lista de comunicados mostra rascunho, situação derivada e público', () => {
    const rascunho = criarComunicado({ titulo: 'Ainda escrevendo' });
    const ativo = criarComunicado({ titulo: 'No ar', publico: cenario.orgA });
    publicarComunicado(ativo.id);

    const pagina = comunicadosDoPainel(cenario.db, cenario.ctxFlex, T0);
    const porId = new Map(pagina.itens.map((i) => [i.id, i]));

    assert.equal(porId.get(rascunho.id)?.situacao, 'RASCUNHO');
    assert.equal(porId.get(rascunho.id)?.publicoRotulo, 'Todas as empresas');
    assert.equal(porId.get(ativo.id)?.situacao, 'ATIVO');
    assert.equal(porId.get(ativo.id)?.publico, cenario.orgA);
    assert.equal(pagina.ativos, 1);
    assert.equal(pagina.rascunhos, 1);
    assert.equal(pagina.podeEditar, true);
    assert.ok(pagina.empresas.length >= 2, 'o seletor de público precisa das empresas');
  });

  it('o dia da vigência volta ao formulário como a pessoa o escolheu', () => {
    const { id } = criarComunicado({ vigenciaInicio: HOJE, vigenciaFim: AMANHA });
    const item = comunicadosDoPainel(cenario.db, cenario.ctxFlex, T0).itens.find(
      (i) => i.id === id,
    );
    assert.equal(item?.inicio, HOJE);
    assert.equal(item?.fim, AMANHA);
  });

  it('a base do Painel conta publicados, rascunhos e categorias', () => {
    const publicado = criarVerbete({ categoria: 'Acesso', titulo: 'Primeiro acesso' });
    criarVerbete({ categoria: 'Faturamento', titulo: 'Segunda via' });
    publicarVerbete(publicado.id);

    const pagina = conhecimentoDoPainel(cenario.db, cenario.ctxFlex);
    assert.equal(pagina.publicados, 1);
    assert.equal(pagina.rascunhos, 1);
    assert.deepEqual(pagina.categorias, ['Acesso', 'Faturamento']);
  });

  it('a edição troca os campos e a Central passa a ler o texto novo', () => {
    const { id } = criarVerbete();
    publicarVerbete(id);

    const editado = salvarVerbete(
      cenario.db,
      cenario.ctxFlex,
      { ...VERBETE, id, titulo: 'Onde fica a nota fiscal?', corpo: 'Resposta nova, bem mais clara.' },
      ESCRITA,
      T0,
    );
    assert.equal(editado.ok, true);
    if (!editado.ok) throw new Error('inalcançável');
    assert.equal(editado.criado, false);

    const lido = verbeteDaCentral(cenario.db, cenario.ctxClienteA, id);
    assert.equal(lido?.titulo, 'Onde fica a nota fiscal?');
    assert.equal(lido?.corpo, 'Resposta nova, bem mais clara.');
  });

  it('editar item que já saiu da lista é recusado, não cria outro', () => {
    const recusa = salvarComunicado(
      cenario.db,
      cenario.ctxFlex,
      { ...COMUNICADO, id: 'cmn_inexistente' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'nao_encontrado');
    assert.equal(comunicadosDoPainel(cenario.db, cenario.ctxFlex, T0).itens.length, 0);
  });
});

// ---------------------------------------------------------------------------
// Permissão e escopo
// ---------------------------------------------------------------------------

describe('permissão', () => {
  it('perfil da Flex sem suporte.ler não abre comunicado nem base', () => {
    const comercial = ctxComPapel(cenario.db, 'COMERCIAL');
    assert.ok(!comercial.permissoes.has('suporte.ler'));
    assert.throws(() => comunicadosDoPainel(cenario.db, comercial, T0), PermissaoNegadaError);
    assert.throws(() => conhecimentoDoPainel(cenario.db, comercial), PermissaoNegadaError);
  });

  it('quem lê mas não tem suporte.responder não grava e não publica', () => {
    const { id } = criarComunicado();
    const verbete = criarVerbete();

    // A permissão existe no papel semeado; o teste a revoga para exercer a
    // guarda, que é o que protege o conteúdo quando a Flex reconfigura um perfil.
    cenario.db.run(
      `DELETE FROM role_permissions
        WHERE role_id = (SELECT id FROM roles WHERE chave = 'SUPORTE')
          AND permission_id = (SELECT id FROM permissions WHERE chave = 'suporte.responder')`,
    );
    const soLeitura = ctxComPapel(cenario.db, 'SUPORTE', 'org_a', { sufixo: 'conteudo' });

    assert.equal(comunicadosDoPainel(cenario.db, soLeitura, T0).podeEditar, false);
    assert.equal(conhecimentoDoPainel(cenario.db, soLeitura).podeEditar, false);

    const gravacao = salvarComunicado(cenario.db, soLeitura, COMUNICADO, ESCRITA, T0);
    assert.equal(gravacao.ok, false);
    if (gravacao.ok) throw new Error('inalcançável');
    assert.equal(gravacao.motivo, 'sem_permissao');

    const publicacao = definirPublicacaoDeComunicado(
      cenario.db,
      soLeitura,
      { id, publicar: true },
      ESCRITA,
      T0,
    );
    assert.equal(publicacao.ok, false);

    const verbeteGravado = salvarVerbete(cenario.db, soLeitura, VERBETE, ESCRITA, T0);
    assert.equal(verbeteGravado.ok, false);

    const verbetePublicado = definirPublicacaoDeVerbete(
      cenario.db,
      soLeitura,
      { id: verbete.id, publicar: true },
      ESCRITA,
      T0,
    );
    assert.equal(verbetePublicado.ok, false);

    // E nada entrou: a recusa é antes da escrita, não depois.
    assert.equal(comunicadosDoPainel(cenario.db, cenario.ctxFlex, T0).itens.length, 1);
    // O verbete continua sendo o único que já existia: o rascunho recusado não
    // entrou. Conferir pela Central não provaria nada — verbete nasce rascunho
    // e some de lá de qualquer jeito.
    assert.equal(conhecimentoDoPainel(cenario.db, cenario.ctxFlex).itens.length, 1);
  });

  it('cliente não abre a tela do Painel, e a Flex não abre a leitura da Central', () => {
    assert.throws(
      () => comunicadosDoPainel(cenario.db, cenario.ctxClienteA, T0),
      EscopoIncorretoError,
    );
    assert.throws(() => conhecimentoDoPainel(cenario.db, cenario.ctxClienteA), EscopoIncorretoError);
    assert.throws(
      () => ajudaDaCentral(cenario.db, cenario.ctxFlex, SEM_FILTRO, T0),
      EscopoIncorretoError,
    );
    assert.throws(
      () => salvarComunicado(cenario.db, cenario.ctxClienteA, COMUNICADO, ESCRITA, T0),
      EscopoIncorretoError,
    );
  });

  it('perfil de cliente sem suporte.ler não vê a ajuda', () => {
    cenario.db.run(
      `DELETE FROM role_permissions
        WHERE role_id = (SELECT id FROM roles WHERE chave = 'CLIENTE_CONSULTA')
          AND permission_id = (SELECT id FROM permissions WHERE chave = 'suporte.ler')`,
    );
    const consulta = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA', cenario.orgA, { sufixo: 'ajuda' });
    assert.throws(
      () => ajudaDaCentral(cenario.db, consulta, SEM_FILTRO, T0),
      PermissaoNegadaError,
    );
    assert.throws(() => verbeteDaCentral(cenario.db, consulta, 'bcn_x'), PermissaoNegadaError);
  });
});

// ---------------------------------------------------------------------------
// Trilha
// ---------------------------------------------------------------------------

describe('trilha', () => {
  it('a criação entra na mesma transação: trilha quebrada não deixa comunicado órfão', () => {
    const db = bancoComTrilhaQuebrada(cenario.db);
    assert.throws(
      () => salvarComunicado(db, cenario.ctxFlex, COMUNICADO, ESCRITA, T0),
      TrilhaQuebradaError,
    );
    const total = cenario.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM comunicados');
    assert.equal(Number(total?.n), 0, 'o comunicado não podia ter ficado sem trilha');
  });

  it('a criação do verbete entra na mesma transação', () => {
    const db = bancoComTrilhaQuebrada(cenario.db);
    assert.throws(
      () => salvarVerbete(db, cenario.ctxFlex, VERBETE, ESCRITA, T0),
      TrilhaQuebradaError,
    );
    const total = cenario.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM base_conhecimento');
    assert.equal(Number(total?.n), 0);
  });

  it('a publicação entra na mesma transação e não muda o estado quando a trilha falha', () => {
    const { id } = criarComunicado();
    const db = bancoComTrilhaQuebrada(cenario.db);
    assert.throws(
      () => definirPublicacaoDeComunicado(db, cenario.ctxFlex, { id, publicar: true }, ESCRITA, T0),
      TrilhaQuebradaError,
    );
    const linha = cenario.db.one<{ publicado_em: string | null }>(
      'SELECT publicado_em FROM comunicados WHERE id = ?',
      [id],
    );
    assert.equal(linha?.publicado_em, null, 'não podia ter publicado sem trilha');
  });

  it('a publicação grava valor anterior e valor novo', () => {
    const { id } = criarComunicado();
    publicarComunicado(id);

    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_COMUNICADO, id);
    const publicacao = eventos.find((e) => e.acao === ACAO_CONTEUDO.comunicadoPublicacao);
    assert.ok(publicacao, 'a publicação tem de estar na trilha');
    assert.equal(publicacao.campo, 'publicado_em');
    assert.equal(publicacao.valor_anterior, null);
    assert.ok(publicacao.valor_novo, 'o valor novo é a data da publicação');
  });

  it('a criação diz o tipo, a vigência e o público', () => {
    const { id } = criarComunicado({ publico: cenario.orgA });
    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_COMUNICADO, id);
    const criacao = eventos.find((e) => e.acao === ACAO_CONTEUDO.comunicadoCriado);
    assert.ok(criacao);
    assert.equal(criacao.organization_id, cenario.orgA, 'a trilha é do tenant do dado tocado');
    const detalhe = JSON.parse(String(criacao.detalhe));
    assert.equal(detalhe.tipo, 'MANUTENCAO');
    assert.equal(detalhe.publico, cenario.orgA);
    assert.ok(detalhe.vigencia?.inicio);
  });

  it('a edição do verbete grava antes e depois de cada campo mexido', () => {
    const { id } = criarVerbete();
    const editado = salvarVerbete(
      cenario.db,
      cenario.ctxFlex,
      { ...VERBETE, id, titulo: 'Título novo', categoria: 'Acesso' },
      ESCRITA,
      T0,
    );
    assert.equal(editado.ok, true);

    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_VERBETE, id).filter(
      (e) => e.acao === ACAO_CONTEUDO.verbeteEditado,
    );
    const porCampo = new Map(eventos.map((e) => [e.campo, e]));
    assert.equal(porCampo.get('titulo')?.valor_anterior, VERBETE.titulo);
    assert.equal(porCampo.get('titulo')?.valor_novo, 'Título novo');
    assert.equal(porCampo.get('categoria')?.valor_anterior, 'Faturamento');
    assert.equal(porCampo.get('categoria')?.valor_novo, 'Acesso');
  });

  it('publicar de novo o que já está publicado não grava segunda linha', () => {
    const { id } = criarComunicado();
    publicarComunicado(id);
    publicarComunicado(id);

    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_COMUNICADO, id).filter(
      (e) => e.acao === ACAO_CONTEUDO.comunicadoPublicacao,
    );
    assert.equal(eventos.length, 1, 'trilha não é lugar de registrar que nada mudou');
  });
});

// ---------------------------------------------------------------------------
// Achados da revisão da tarefa
// ---------------------------------------------------------------------------

describe('empresa excluída', () => {
  it('não entra no seletor de público-alvo nem é aceita como alvo', () => {
    cenario.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [
      T0.toISOString(),
      cenario.orgB,
    ]);

    const empresas = comunicadosDoPainel(cenario.db, cenario.ctxFlex, T0).empresas;
    assert.ok(
      !empresas.some((e) => e.id === cenario.orgB),
      'empresa excluída não é público-alvo de comunicado nenhum',
    );

    const recusa = salvarComunicado(
      cenario.db,
      cenario.ctxFlex,
      { ...COMUNICADO, publico: cenario.orgB },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.ok(recusa.campos?.publico);
  });
});

describe('publicação fora da vigência', () => {
  it('diz qual situação o comunicado passou a ter, em vez de prometer a Central', () => {
    const encerrado = criarComunicado({
      vigenciaInicio: SEMANA_PASSADA,
      vigenciaFim: ONTEM,
    });
    const programado = criarComunicado({ titulo: 'Semana que vem', vigenciaInicio: AMANHA });

    const umEncerrado = publicarComunicado(encerrado.id);
    assert.equal(umEncerrado.ok, true);
    if (!umEncerrado.ok) throw new Error('inalcançável');
    assert.equal(umEncerrado.situacao, 'ENCERRADO');

    const umProgramado = publicarComunicado(programado.id);
    if (!umProgramado.ok) throw new Error('inalcançável');
    assert.equal(umProgramado.situacao, 'PROGRAMADO');

    const umAtivo = publicarComunicado(criarComunicado({ titulo: 'Agora' }).id);
    if (!umAtivo.ok) throw new Error('inalcançável');
    assert.equal(umAtivo.situacao, 'ATIVO');
  });
});

describe('troca de público-alvo', () => {
  it('deixa linha de trilha também na empresa que deixa de receber', () => {
    const { id } = criarComunicado({ publico: cenario.orgA });
    publicarComunicado(id);

    const editado = salvarComunicado(
      cenario.db,
      cenario.ctxFlex,
      { ...COMUNICADO, id, publico: cenario.orgB },
      ESCRITA,
      T0,
    );
    assert.equal(editado.ok, true);

    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_COMUNICADO, id).filter(
      (e) => e.acao === ACAO_CONTEUDO.comunicadoEditado,
    );
    const daAlfa = eventos.filter((e) => e.organization_id === cenario.orgA);
    const daBeta = eventos.filter((e) => e.organization_id === cenario.orgB);
    assert.ok(daBeta.length > 0, 'a empresa nova precisa da linha');
    assert.ok(
      daAlfa.some((e) => e.campo === 'organization_id'),
      'a empresa que deixou de receber também precisa saber disso pela trilha dela',
    );

    // E o comunicado some mesmo da Central da Alfa.
    assert.equal(
      ajudaDaCentral(cenario.db, cenario.ctxClienteA, SEM_FILTRO, T0).comunicadosAtivos.length,
      0,
    );
    assert.equal(
      ajudaDaCentral(cenario.db, cenario.ctxClienteB, SEM_FILTRO, T0).comunicadosAtivos.length,
      1,
    );
  });
});
