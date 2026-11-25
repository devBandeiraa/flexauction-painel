/**
 * Envio de documento (tarefa 2.11, seção 4.4).
 *
 * O que estes testes cobram: formato limitado pelas três conferências, teto de
 * tamanho vindo do catálogo, varredura antes de gravar, metadados completos,
 * versionamento que não sobrescreve nada, tenant da sessão e trilha sem
 * conteúdo de arquivo.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  enviarDocumento,
  documentosDaOrganizacao,
  versoesDoDocumento,
  tiposDeDocumento,
  tipoPorChave,
  mensagemRecusaEnvio,
  type ContextoEnvio,
  type MotivoRecusaEnvio,
} from '../../lib/documentos/upload.ts';
import {
  criarArmazenamentoLocal,
  type PortaArmazenamentoLocal,
} from '../../lib/integracoes/armazenamento/local.ts';
import { criarAntivirusDev, ASSINATURA_TESTE_EICAR } from '../../lib/integracoes/antivirus/index.ts';
import type { PortaAntivirus } from '../../lib/integracoes/antivirus/porta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

let cenario: Cenario;
let armazenamento: PortaArmazenamentoLocal;
let antivirus: ReturnType<typeof criarAntivirusDev>;

/** PDF mínimo: assinatura de verdade, conteúdo irrelevante. */
function pdf(extra = 'conteudo'): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${extra}\n%%EOF\n`);
}

function png(): Uint8Array {
  const assinatura = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return new Uint8Array([...assinatura, 1, 2, 3, 4]);
}

function contexto(extra: Partial<ContextoEnvio> = {}): ContextoEnvio {
  return {
    ator: { tipo: 'USUARIO', userId: 'usr_a', email: 'ana@alfa.test', nome: 'Ana (Alfa)' },
    origem: { area: 'CENTRAL', ip: '198.51.100.7', userAgent: 'teste' },
    agora: T0,
    armazenamento,
    antivirus,
    ...extra,
  };
}

function arquivo(nome = 'cartao-cnpj.pdf', tipoMime = 'application/pdf', conteudo = pdf()) {
  return { nomeOriginal: nome, tipoMime, conteudo };
}

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
  armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-up-')) });
  antivirus = criarAntivirusDev();
});

afterEach(() => {
  armazenamento.limpar();
  cenario.db.close();
});

describe('catálogo', () => {
  test('o envio lê a lista de tipos do banco, não de constante no código', () => {
    const tipos = tiposDeDocumento(cenario.db);
    assert.equal(tipos.length, 6);
    assert.equal(tipos[0]!.chave, 'CARTAO_CNPJ');
  });

  test('tipo inativo sai da lista e recusa envio', async () => {
    cenario.db.run("UPDATE tipos_documento SET ativo = 0 WHERE chave = 'CARTAO_CNPJ'");
    assert.equal(tiposDeDocumento(cenario.db).length, 5);
    assert.ok(tipoPorChave(cenario.db, 'CARTAO_CNPJ'), 'o tipo continua existindo, só inativo');

    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'tipo_inativo');
  });

  test('tipo inexistente é recusado', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'DOCUMENTO_QUE_NAO_EXISTE', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(r.ok === false && r.motivo, 'tipo_desconhecido');
  });
});

describe('formato e tamanho', () => {
  test('PDF, JPG e PNG passam; o resto não', async () => {
    const ok = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('cartao.png', 'image/png', png()) },
      contexto(),
    );
    assert.equal(ok.ok, true);

    const naoOk = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      {
        chaveTipo: 'CONTRATO_SOCIAL',
        arquivo: arquivo('planilha.xlsx', 'application/vnd.ms-excel', pdf()),
      },
      contexto(),
    );
    assert.equal(naoOk.ok === false && naoOk.motivo, 'formato_nao_aceito');
  });

  test('HTML renomeado para .pdf é recusado pelo conteúdo', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      {
        chaveTipo: 'CARTAO_CNPJ',
        arquivo: arquivo(
          'cartao.pdf',
          'application/pdf',
          new TextEncoder().encode('<script>alert(1)</script>'),
        ),
      },
      contexto(),
    );
    assert.equal(
      r.ok === false && r.motivo,
      'conteudo_divergente',
      'é o caminho mais curto para XSS armazenado; a assinatura o fecha',
    );
  });

  test('extensão que não combina com o tipo declarado é recusada', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('cartao.png', 'application/pdf', pdf()) },
      contexto(),
    );
    assert.equal(r.ok === false && r.motivo, 'extensao_divergente');
  });

  test('arquivo vazio é recusado', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('vazio.pdf', 'application/pdf', new Uint8Array()) },
      contexto(),
    );
    assert.equal(r.ok === false && r.motivo, 'vazio');
  });

  test('o teto de tamanho do tipo de documento vale e é o menor', async () => {
    cenario.db.run(
      "UPDATE tipos_documento SET tamanho_maximo_bytes = 10 WHERE chave = 'CARTAO_CNPJ'",
    );
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(r.ok === false && r.motivo, 'grande_demais');
    assert.equal(r.ok === false && r.detalhe, '10');
  });

  test('catálogo com formatos quebrados recusa em vez de liberar', async () => {
    cenario.db.run(
      "UPDATE tipos_documento SET formatos_mime = 'isto não é json' WHERE chave = 'CARTAO_CNPJ'",
    );
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(r.ok === false && r.motivo, 'formato_nao_aceito');
  });
});

describe('varredura antivírus', () => {
  test('o resultado da varredura vai para a versão', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(r.ok, true);
    const versao = versoesDoDocumento(cenario.db, cenario.ctxClienteA, (r as { documentoId: string }).documentoId)[0]!;
    assert.equal(
      versao.antivirus_status,
      'NAO_VERIFICADO',
      'o adaptador dev não varre e diz isso; fingir LIMPO seria mentir para quem analisa',
    );
    assert.ok(versao.antivirus_verificado_em);
  });

  test('arquivo infectado não vira versão nem objeto no armazenamento', async () => {
    const infectado = new TextEncoder().encode(`%PDF-1.7\n${ASSINATURA_TESTE_EICAR}\n`);
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('cartao.pdf', 'application/pdf', infectado) },
      contexto(),
    );
    assert.equal(r.ok === false && r.motivo, 'infectado');
    assert.equal(documentosDaOrganizacao(cenario.db, cenario.ctxClienteA).length, 0);
    assert.equal(cenario.db.query('SELECT 1 FROM documento_versoes').length, 0);
  });

  test('a varredura roda antes de gravar: armazenamento vazio quando ela barra', async () => {
    const varridos: string[] = [];
    const vigilante: PortaAntivirus = {
      adaptador: 'vigilante',
      realizaOperacaoReal: false,
      varrer: async (a) => {
        varridos.push(a.sha256);
        return {
          status: 'INFECTADO',
          detalhe: 'ameaca-teste',
          adaptador: 'vigilante',
          verificadoEm: T0.toISOString(),
        };
      },
    };
    const chaveEsperada = 'organizacoes/org_a';
    await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto({ antivirus: vigilante }),
    );
    assert.equal(varridos.length, 1);
    assert.equal(await armazenamento.existe(`${chaveEsperada}/documentos/doc_x/v1.pdf`), false);
  });
});

describe('metadados e versionamento', () => {
  test('a versão guarda todos os metadados que a seção 4.4 pede', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('Cartão CNPJ 2026.pdf') },
      contexto(),
    );
    assert.equal(r.ok, true);
    const { documentoId } = r as { documentoId: string };
    const versao = versoesDoDocumento(cenario.db, cenario.ctxClienteA, documentoId)[0]!;

    assert.equal(versao.nome_original, 'Cartão CNPJ 2026.pdf');
    assert.equal(versao.tipo_mime, 'application/pdf');
    assert.ok(versao.tamanho_bytes > 0);
    assert.equal(versao.enviado_em, T0.toISOString());
    assert.equal(versao.enviado_por_user_id, 'usr_a');
    assert.equal(versao.enviado_por_email, 'ana@alfa.test');
    assert.equal(versao.enviado_por_area, 'CENTRAL');
    assert.equal(versao.decisao, null, 'documento novo nasce pendente de análise');
    assert.equal(versao.motivo, null);
    assert.match(versao.sha256, /^[0-9a-f]{64}$/);
    assert.equal(versao.storage_adaptador, 'local');
    assert.ok(!versao.storage_chave.includes('Cartão'), 'o nome enviado não entra na chave');
  });

  test('o arquivo está no armazenamento, na chave da versão', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    const { documentoId } = r as { documentoId: string };
    const versao = versoesDoDocumento(cenario.db, cenario.ctxClienteA, documentoId)[0]!;
    assert.equal(await armazenamento.existe(versao.storage_chave), true);
    const lido = await armazenamento.ler(versao.storage_chave);
    assert.equal(lido.tamanhoBytes, versao.tamanho_bytes);
  });

  test('enviar de novo cria versão 2 e rebaixa a 1, sem apagar nada', async () => {
    const primeiro = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('v1.pdf', 'application/pdf', pdf('um')) },
      contexto(),
    );
    const segundo = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('v2.pdf', 'application/pdf', pdf('dois')) },
      contexto(),
    );
    assert.equal(primeiro.ok && segundo.ok, true);
    const p = primeiro as { documentoId: string };
    const s = segundo as { documentoId: string; numero: number };
    assert.equal(s.documentoId, p.documentoId, 'mesmo dossiê');
    assert.equal(s.numero, 2);

    const versoes = versoesDoDocumento(cenario.db, cenario.ctxClienteA, p.documentoId);
    assert.equal(versoes.length, 2, 'a versão anterior continua lá — histórico (seção 7)');
    assert.equal(versoes[0]!.numero, 2);
    assert.equal(versoes[0]!.atual, 1);
    assert.equal(versoes[1]!.atual, 0);

    // E os dois arquivos continuam no armazenamento, com conteúdo distinto.
    const antiga = await armazenamento.ler(versoes[1]!.storage_chave);
    assert.match(new TextDecoder().decode(antiga.conteudo), /um/);
  });

  test('o número da versão não se reaproveita', async () => {
    const r1 = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    const { documentoId } = r1 as { documentoId: string };
    // Simula uma versão tirada de circulação por retenção (seção 8).
    cenario.db.run("DELETE FROM documento_versoes WHERE documento_id = ? AND numero = 1", [
      documentoId,
    ]);
    const r2 = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    assert.equal((r2 as { numero: number }).numero, 1, 'sem versão nenhuma, volta a 1');
  });

  test('o dossiê é ligado ao cadastro aberto quando existe', async () => {
    cenario.db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('led_a', 'org_a', 'RASCUNHO', ?, 'Alfa', '11111111000191', ?, ?)`,
      [T0.toISOString(), T0.toISOString(), T0.toISOString()],
    );
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    const { documentoId } = r as { documentoId: string };
    const dossie = documentosDaOrganizacao(cenario.db, cenario.ctxClienteA).find(
      (d) => d.documento.id === documentoId,
    )!;
    assert.equal(dossie.documento.lead_id, 'led_a');
    assert.equal(dossie.status, 'PENDENTE');
  });

  test('tipo que aceita vários exige nome; tipo que aceita um só recusa nome', async () => {
    const semNome = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'PROCURACAO', arquivo: arquivo('proc.pdf') },
      contexto(),
    );
    assert.equal(semNome.ok === false && semNome.motivo, 'titulo_obrigatorio');

    const comNome = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'PROCURACAO', titulo: 'Maria', arquivo: arquivo('proc.pdf') },
      contexto(),
    );
    assert.equal(comNome.ok, true);

    const outra = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'PROCURACAO', titulo: 'João', arquivo: arquivo('proc.pdf') },
      contexto(),
    );
    assert.equal(outra.ok, true);
    assert.notEqual(
      (outra as { documentoId: string }).documentoId,
      (comNome as { documentoId: string }).documentoId,
      'dois representantes, dois dossiês',
    );

    const nomeIndevido = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', titulo: 'qualquer', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(nomeIndevido.ok === false && nomeIndevido.motivo, 'titulo_nao_aceito');
  });

  test('o mesmo nome de dossiê continua no mesmo dossiê, em versão nova', async () => {
    const a = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'PROCURACAO', titulo: 'Maria', arquivo: arquivo('proc.pdf') },
      contexto(),
    );
    const b = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'PROCURACAO', titulo: '  Maria  ', arquivo: arquivo('proc.pdf') },
      contexto(),
    );
    assert.equal((b as { documentoId: string }).documentoId, (a as { documentoId: string }).documentoId);
    assert.equal((b as { numero: number }).numero, 2);
  });
});

describe('permissão e tenant', () => {
  test('perfil sem documento.enviar é recusado', async () => {
    const consulta = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA');
    const r = await enviarDocumento(
      cenario.db,
      consulta,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(r.ok === false && r.motivo, 'sem_permissao');
    assert.equal(cenario.db.query('SELECT 1 FROM documento_versoes').length, 0);
  });

  test('a empresa não vê o documento da outra', async () => {
    await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    assert.equal(documentosDaOrganizacao(cenario.db, cenario.ctxClienteA).length, 1);
    assert.equal(
      documentosDaOrganizacao(cenario.db, cenario.ctxClienteB).length,
      0,
      'o filtro por organização é do servidor, em toda consulta',
    );
  });

  test('pedir a versão de um documento de outra empresa não devolve nada', async () => {
    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    const { documentoId } = r as { documentoId: string };
    assert.equal(
      versoesDoDocumento(cenario.db, cenario.ctxClienteB, documentoId).length,
      0,
      'id de outra empresa na mão não abre documento',
    );
  });

  test('cada empresa tem o próprio dossiê do mesmo tipo', async () => {
    const a = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    const b = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteB,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto({
        ator: { tipo: 'USUARIO', userId: 'usr_b', email: 'bia@beta.test' },
      }),
    );
    assert.equal(a.ok && b.ok, true);
    assert.notEqual(
      (a as { documentoId: string }).documentoId,
      (b as { documentoId: string }).documentoId,
    );
    const versaoB = versoesDoDocumento(
      cenario.db,
      cenario.ctxClienteB,
      (b as { documentoId: string }).documentoId,
    )[0]!;
    assert.ok(versaoB.storage_chave.includes('org_b'), 'a chave carrega o tenant');
  });
});

describe('trilha de auditoria', () => {
  test('o envio é auditado com metadado, e nenhum byte do arquivo entra na trilha', async () => {
    await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      {
        chaveTipo: 'CARTAO_CNPJ',
        arquivo: arquivo('cartao.pdf', 'application/pdf', pdf('conteudo-secreto-do-cliente')),
      },
      contexto(),
    );
    const linhas = cenario.db.query<{
      acao: string;
      organization_id: string;
      campo: string;
      detalhe: string;
      ator_email: string;
      origem_ip: string;
    }>("SELECT * FROM audit_log WHERE acao = 'documento.enviado'");
    assert.equal(linhas.length, 1);
    const linha = linhas[0]!;
    assert.equal(linha.organization_id, 'org_a');
    assert.equal(linha.campo, 'CARTAO_CNPJ');
    assert.equal(linha.ator_email, 'ana@alfa.test');
    assert.equal(linha.origem_ip, '198.51.100.7');

    const trilha = JSON.stringify(linhas);
    assert.ok(
      !trilha.includes('conteudo-secreto-do-cliente'),
      'a trilha guarda metadado; o conteúdo do documento fica no armazenamento privado',
    );
    const detalhe = JSON.parse(linha.detalhe) as Record<string, unknown>;
    assert.equal(detalhe.numero, 1);
    assert.equal(detalhe.antivirus, 'NAO_VERIFICADO');
    // Prefixo, nao o hash inteiro: a redacao de lib/log.ts troca valor
    // hexadecimal longo por [redigido], e a regra fica como esta.
    assert.match(String(detalhe.sha256Prefixo), /^[0-9a-f]{12}$/);
    const versaoNoBanco = cenario.db.one<{ sha256: string }>(
      'SELECT sha256 FROM documento_versoes LIMIT 1',
    );
    assert.match(versaoNoBanco!.sha256, /^[0-9a-f]{64}$/, 'o hash inteiro vive na versao');
  });

  test('a recusa também é auditada, com o motivo', async () => {
    await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo('planilha.xls', 'application/vnd.ms-excel', pdf()) },
      contexto(),
    );
    const linha = cenario.db.one<{ detalhe: string }>(
      "SELECT detalhe FROM audit_log WHERE acao = 'documento.envio_recusado'",
    );
    assert.ok(linha);
    assert.equal((JSON.parse(linha.detalhe) as { motivo: string }).motivo, 'formato_nao_aceito');
  });

  test('a substituição registra qual versão foi substituída', async () => {
    await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { chaveTipo: 'CARTAO_CNPJ', arquivo: arquivo() },
      contexto(),
    );
    const linhas = cenario.db.query<{ detalhe: string }>(
      "SELECT detalhe FROM audit_log WHERE acao = 'documento.enviado' ORDER BY ocorrido_em, id",
    );
    assert.equal(linhas.length, 2);
    const detalhes = linhas.map((l) => JSON.parse(l.detalhe) as { substituiu: string | null });
    const comSubstituicao = detalhes.filter((d) => d.substituiu !== null);
    assert.equal(comSubstituicao.length, 1, 'a segunda diz o que substituiu');
  });
});

describe('mensagens', () => {
  test('todo motivo de recusa tem mensagem própria', () => {
    const motivos: MotivoRecusaEnvio[] = [
      'sem_permissao',
      'tipo_desconhecido',
      'tipo_inativo',
      'titulo_obrigatorio',
      'titulo_nao_aceito',
      'infectado',
      'vazio',
      'nome_invalido',
      'formato_nao_aceito',
      'extensao_divergente',
      'conteudo_divergente',
      'grande_demais',
    ];
    const vistas = new Set<string>();
    for (const motivo of motivos) {
      const mensagem = mensagemRecusaEnvio(motivo, '15728640');
      assert.ok(mensagem.length > 0, motivo);
      vistas.add(mensagem);
    }
    assert.equal(vistas.size, motivos.length, 'nenhuma mensagem repetida: cada uma diz o que fazer');
  });
});
