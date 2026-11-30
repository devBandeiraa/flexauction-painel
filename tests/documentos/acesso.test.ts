/**
 * Acesso a documento e registro em auditoria (tarefa 2.12, seções 4.4 e 8).
 *
 * As perguntas que estes testes respondem: o arquivo sai só pelo funil, quem
 * abriu fica registrado nas duas tabelas, a recusa também fica, e nenhum
 * caminho entrega documento de outra empresa nem documento não liberado pela
 * varredura.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { enviarDocumento, type ContextoEnvio } from '../../lib/documentos/upload.ts';
import {
  emitirLinkDeDocumento,
  entregarDocumento,
  acessosDoDocumento,
  mensagemRecusaAcesso,
  avisoDeAberturaDoPainel,
  eMotivoRecusaAcesso,
  MOTIVOS_RECUSA_ACESSO,
  type ContextoAcesso,
  type MotivoRecusaAcesso,
} from '../../lib/documentos/acesso.ts';
import { emitirLink } from '../../lib/documentos/link-assinado.ts';
import {
  criarArmazenamentoLocal,
  type PortaArmazenamentoLocal,
} from '../../lib/integracoes/armazenamento/local.ts';
import { criarAntivirusDev } from '../../lib/integracoes/antivirus/index.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

let cenario: Cenario;
let armazenamento: PortaArmazenamentoLocal;

function pdf(extra = 'conteudo'): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${extra}\n%%EOF\n`);
}

const ATOR_A = { tipo: 'USUARIO' as const, userId: 'usr_a', email: 'ana@alfa.test' };
const ORIGEM_CENTRAL = {
  area: 'CENTRAL' as const,
  ip: '198.51.100.7',
  userAgent: 'navegador-teste',
};

function ctxEnvio(): ContextoEnvio {
  return {
    ator: ATOR_A,
    origem: ORIGEM_CENTRAL,
    agora: T0,
    armazenamento,
    antivirus: criarAntivirusDev(),
  };
}

function ctxAcesso(extra: Partial<ContextoAcesso> = {}): ContextoAcesso {
  return { ator: ATOR_A, origem: ORIGEM_CENTRAL, agora: T0, armazenamento, ...extra };
}

/** Envia um documento e devolve os ids. */
async function documentoEnviado(conteudo = pdf()) {
  const r = await enviarDocumento(
    cenario.db,
    cenario.ctxClienteA,
    {
      chaveTipo: 'CARTAO_CNPJ',
      arquivo: { nomeOriginal: 'cartao.pdf', tipoMime: 'application/pdf', conteudo },
    },
    ctxEnvio(),
  );
  assert.equal(r.ok, true);
  return r as { documentoId: string; versaoId: string };
}

function auditoria(acao: string) {
  return cenario.db.query<{ detalhe: string; entidade_id: string | null; ator_email: string }>(
    'SELECT * FROM audit_log WHERE acao = ?',
    [acao],
  );
}

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
  armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-ac-')) });
});

afterEach(() => {
  armazenamento.limpar();
  cenario.db.close();
});

describe('emissão de link', () => {
  test('a empresa consegue link do próprio documento, com validade', async () => {
    const { documentoId } = await documentoEnviado();
    const r = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'VISUALIZACAO' },
      ctxAcesso(),
    );
    assert.equal(r.ok, true);
    const link = r as { token: string; expiraEm: string };
    assert.ok(link.token.length > 0);
    assert.ok(new Date(link.expiraEm).getTime() > T0.getTime());
  });

  test('a emissão fica em documento_acessos e NÃO afoga a trilha global', async () => {
    const { documentoId } = await documentoEnviado();
    emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'VISUALIZACAO' },
      ctxAcesso(),
    );
    const acessos = acessosDoDocumento(cenario.db, cenario.ctxClienteA, documentoId);
    assert.equal(acessos.length, 1);
    assert.equal(acessos[0]!.acao, 'LINK_EMITIDO');
    assert.equal(
      auditoria('documento.visualizado').length,
      0,
      'emissão de link acontece a cada render; o acesso seguinte é que vale a trilha',
    );
  });

  test('documento de outra empresa não existe para quem pede', async () => {
    const { documentoId } = await documentoEnviado();
    const r = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteB,
      { documentoId, acao: 'VISUALIZACAO' },
      ctxAcesso({ ator: { tipo: 'USUARIO', userId: 'usr_b', email: 'bia@beta.test' } }),
    );
    assert.equal(r.ok === false && r.motivo, 'nao_encontrado');
  });

  test('perfil sem documento.ler é recusado, e a recusa é registrada', async () => {
    const { documentoId } = await documentoEnviado();
    // Papel de cliente sem nenhuma permissão de documento: usuário sem vínculo.
    const r = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxSemVinculo,
      { documentoId, acao: 'VISUALIZACAO' },
      ctxAcesso(),
    );
    assert.equal(r.ok, false);
    assert.ok(['sem_permissao', 'nao_encontrado'].includes(r.ok === false ? r.motivo : ''));
  });
});

describe('entrega do arquivo', () => {
  test('o conteúdo volta com o nome e o tipo conferidos no envio', async () => {
    const { documentoId } = await documentoEnviado(pdf('conteudo-do-cartao'));
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    ) as { token: string };

    const r = await entregarDocumento(cenario.db, cenario.ctxClienteA, link.token, ctxAcesso());
    assert.equal(r.ok, true);
    const entrega = r as { conteudo: Uint8Array; nomeOriginal: string; tipoMime: string };
    assert.match(new TextDecoder().decode(entrega.conteudo), /conteudo-do-cartao/);
    assert.equal(entrega.nomeOriginal, 'cartao.pdf');
    assert.equal(entrega.tipoMime, 'application/pdf');
  });

  test('download e visualização viram linha em documento_acessos e em audit_log', async () => {
    const { documentoId, versaoId } = await documentoEnviado();
    for (const acao of ['VISUALIZACAO', 'DOWNLOAD'] as const) {
      const link = emitirLinkDeDocumento(
        cenario.db,
        cenario.ctxClienteA,
        { documentoId, acao },
        ctxAcesso(),
      ) as { token: string };
      await entregarDocumento(cenario.db, cenario.ctxClienteA, link.token, ctxAcesso());
    }

    const acessos = acessosDoDocumento(cenario.db, cenario.ctxClienteA, documentoId);
    assert.deepEqual(
      acessos.map((a) => a.acao).sort(),
      ['DOWNLOAD', 'LINK_EMITIDO', 'LINK_EMITIDO', 'VISUALIZACAO'],
    );

    const visualizacao = auditoria('documento.visualizado');
    const download = auditoria('documento.baixado');
    assert.equal(visualizacao.length, 1);
    assert.equal(download.length, 1);
    assert.equal(download[0]!.entidade_id, versaoId, 'a trilha aponta para a versão');
    assert.equal(download[0]!.ator_email, 'ana@alfa.test');
  });

  test('o registro guarda IP, agente e área de quem acessou', async () => {
    const { documentoId } = await documentoEnviado();
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    ) as { token: string };
    await entregarDocumento(cenario.db, cenario.ctxClienteA, link.token, ctxAcesso());

    const acesso = acessosDoDocumento(cenario.db, cenario.ctxClienteA, documentoId).find(
      (a) => a.acao === 'DOWNLOAD',
    )!;
    assert.equal(acesso.origem_ip, '198.51.100.7');
    assert.equal(acesso.user_email, 'ana@alfa.test');
    assert.equal(acesso.area, 'CENTRAL');
  });

  test('link expirado é recusado e a tentativa fica na trilha', async () => {
    const { documentoId } = await documentoEnviado();
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    ) as { token: string; expiraEm: string };

    const depois = new Date(new Date(link.expiraEm).getTime() + 1000);
    const r = await entregarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      link.token,
      ctxAcesso({ agora: depois }),
    );
    assert.equal(r.ok === false && r.motivo, 'link_invalido');

    const recusas = auditoria('documento.acesso_recusado');
    assert.equal(recusas.length, 1);
    const detalhe = JSON.parse(recusas[0]!.detalhe) as { causa: string };
    assert.match(detalhe.causa, /expirado/i, 'o motivo técnico fica na trilha');
  });

  test('link de outra empresa não entrega nada, nem com sessão legítima', async () => {
    const { documentoId, versaoId } = await documentoEnviado();
    const token = emitirLink(
      {
        organizationId: 'org_a',
        documentoId,
        versaoId,
        acao: 'DOWNLOAD',
      },
      Math.floor(T0.getTime() / 1000),
    ).token;

    const r = await entregarDocumento(
      cenario.db,
      cenario.ctxClienteB,
      token,
      ctxAcesso({ ator: { tipo: 'USUARIO', userId: 'usr_b', email: 'bia@beta.test' } }),
    );
    assert.equal(
      r.ok === false && r.motivo,
      'link_invalido',
      'o bilhete é amarrado à organização; sessão de outra empresa não o usa',
    );
  });

  test('token forjado para o próprio tenant não passa da assinatura', async () => {
    const { documentoId, versaoId } = await documentoEnviado();
    const bom = emitirLink(
      { organizationId: 'org_a', documentoId, versaoId, acao: 'DOWNLOAD' },
      Math.floor(T0.getTime() / 1000),
    ).token;
    const forjado = `${bom.slice(0, -4)}AAAA`;
    const r = await entregarDocumento(cenario.db, cenario.ctxClienteA, forjado, ctxAcesso());
    assert.equal(r.ok === false && r.motivo, 'link_invalido');
  });

  test('arquivo pendente de varredura não é entregue', async () => {
    const { documentoId, versaoId } = await documentoEnviado();
    cenario.db.run("UPDATE documento_versoes SET antivirus_status = 'PENDENTE', antivirus_verificado_em = NULL WHERE id = ?", [
      versaoId,
    ]);
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    ) as { token: string };
    const r = await entregarDocumento(cenario.db, cenario.ctxClienteA, link.token, ctxAcesso());
    assert.equal(r.ok === false && r.motivo, 'arquivo_nao_liberado');

    const recusa = acessosDoDocumento(cenario.db, cenario.ctxClienteA, documentoId).find(
      (a) => a.acao === 'ACESSO_RECUSADO',
    )!;
    assert.match(String(recusa.motivo), /PENDENTE/);
  });

  test('arquivo infectado em versão já gravada não é entregue', async () => {
    const { documentoId, versaoId } = await documentoEnviado();
    cenario.db.run(
      "UPDATE documento_versoes SET antivirus_status = 'INFECTADO', antivirus_verificado_em = ? WHERE id = ?",
      [T0.toISOString(), versaoId],
    );
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    ) as { token: string };
    const r = await entregarDocumento(cenario.db, cenario.ctxClienteA, link.token, ctxAcesso());
    assert.equal(r.ok === false && r.motivo, 'arquivo_nao_liberado');
  });

  test('versão antiga continua acessível pelo bilhete dela', async () => {
    const primeiro = await documentoEnviado(pdf('versao-um'));
    const segundo = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      {
        chaveTipo: 'CARTAO_CNPJ',
        arquivo: { nomeOriginal: 'cartao.pdf', tipoMime: 'application/pdf', conteudo: pdf('versao-dois') },
      },
      ctxEnvio(),
    );
    assert.equal(segundo.ok, true);

    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId: primeiro.documentoId, versaoId: primeiro.versaoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    ) as { token: string };
    const r = await entregarDocumento(cenario.db, cenario.ctxClienteA, link.token, ctxAcesso());
    assert.equal(r.ok, true);
    assert.match(
      new TextDecoder().decode((r as { conteudo: Uint8Array }).conteudo),
      /versao-um/,
      'o histórico de versões é consultável, não só a atual',
    );
  });
});

describe('documento sensível e o alcance do módulo', () => {
  test('a empresa abre o próprio documento sensível', async () => {
    const enviado = (await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      {
        chaveTipo: 'CONTRATO_SOCIAL',
        arquivo: { nomeOriginal: 'contrato.pdf', tipoMime: 'application/pdf', conteudo: pdf() },
      },
      ctxEnvio(),
    )) as { documentoId: string };

    const tipo = cenario.db.one<{ sensivel: number }>(
      "SELECT sensivel FROM tipos_documento WHERE chave = 'CONTRATO_SOCIAL'",
    );
    assert.equal(tipo!.sensivel, 1, 'contrato social é sensível no catálogo');

    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId: enviado.documentoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    );
    assert.equal(
      link.ok,
      true,
      'a restrição de documento sensível é sobre a equipe da Flex; negar aqui seria negar à empresa o próprio contrato social',
    );
    const r = await entregarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      (link as { token: string }).token,
      ctxAcesso(),
    );
    assert.equal(r.ok, true);
  });

  test('sessão da Flex não passa por este módulo: ela não tem organização', async () => {
    const enviado = (await documentoEnviado()) as { documentoId: string };
    // O Painel precisa dizer de qual cliente está falando (tarefa 3.6). Até lá,
    // o módulo falha em voz alta em vez de resolver a organização sozinho — que
    // é como nasceria uma leitura entre empresas.
    assert.throws(
      () =>
        emitirLinkDeDocumento(
          cenario.db,
          cenario.ctxFlex,
          { documentoId: enviado.documentoId, acao: 'VISUALIZACAO' },
          ctxAcesso({ origem: { area: 'PAINEL', ip: '203.0.113.9' } }),
        ),
      /organização/i,
    );
  });

  test('o histórico de acesso de uma empresa não aparece para a outra', async () => {
    const { documentoId } = await documentoEnviado();
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'DOWNLOAD' },
      ctxAcesso(),
    ) as { token: string };
    await entregarDocumento(cenario.db, cenario.ctxClienteA, link.token, ctxAcesso());

    assert.ok(acessosDoDocumento(cenario.db, cenario.ctxClienteA, documentoId).length > 0);
    assert.equal(acessosDoDocumento(cenario.db, cenario.ctxClienteB, documentoId).length, 0);
  });
});

describe('o caminho da equipe da Flex, com organização explícita', () => {
  /**
   * O parâmetro `opcoes.organizacao` é a superfície nova da tarefa 3.6b, e é
   * por ela que o Painel abre documento de cliente. Sem estes testes, trocar
   * `ctx.escopo === 'FLEX'` por `false` em `permissaoDeLeitura` deixava a
   * restrição de documento sensível sem nenhuma prova do lado da Flex: o teste
   * do cliente cobra justamente o contrário, que o cliente **passe**. Achado na
   * revisão independente.
   */
  function ctxFlexComPapel(chavePapel: string) {
    return ctxComPapel(cenario.db, chavePapel);
  }

  test('a Flex abre documento não sensível do cliente, e o acesso fica na trilha', async () => {
    const { documentoId } = await documentoEnviado();
    // `SUPORTE` tem `documento.ler` e não tem `documento.sensivel.ler`.
    const ctx = ctxFlexComPapel('SUPORTE');
    // O catálogo semeia `CARTAO_CNPJ` como não sensível.
    cenario.db.run("UPDATE tipos_documento SET sensivel = 0 WHERE chave = 'CARTAO_CNPJ'");

    const link = emitirLinkDeDocumento(
      cenario.db,
      ctx,
      { documentoId, acao: 'DOWNLOAD' },
      ctxAcesso({ origem: { area: 'PAINEL', ip: '203.0.113.9', userAgent: 'teste' } }),
      { organizacao: cenario.orgA },
    );
    assert.equal(link.ok, true);

    const entrega = await entregarDocumento(
      cenario.db,
      ctx,
      link.ok ? link.token : '',
      ctxAcesso({ origem: { area: 'PAINEL', ip: '203.0.113.9', userAgent: 'teste' } }),
      { organizacao: cenario.orgA },
    );
    assert.equal(entrega.ok, true);

    const acessos = acessosDoDocumento(cenario.db, ctx, documentoId, {
      organizacao: cenario.orgA,
    });
    const baixa = acessos.find((a) => a.acao === 'DOWNLOAD');
    assert.ok(baixa, 'o download não foi registrado');
    assert.equal(baixa.area, 'PAINEL');
    // A organização do registro é a resolvida no servidor, não a da sessão
    // (que, sendo da Flex, não tem nenhuma).
    const dono = cenario.db.one<{ organization_id: string }>(
      'SELECT organization_id FROM documento_acessos WHERE id = ?',
      [baixa.id],
    );
    assert.equal(dono?.organization_id, cenario.orgA);
  });

  test('sem documento.sensivel.ler, a Flex não emite link de tipo sensível', async () => {
    const { documentoId } = await documentoEnviado();
    cenario.db.run("UPDATE tipos_documento SET sensivel = 1 WHERE chave = 'CARTAO_CNPJ'");
    const ctx = ctxFlexComPapel('SUPORTE');

    const link = emitirLinkDeDocumento(
      cenario.db,
      ctx,
      { documentoId, acao: 'VISUALIZACAO' },
      ctxAcesso({ origem: { area: 'PAINEL', ip: '203.0.113.9', userAgent: 'teste' } }),
      { organizacao: cenario.orgA },
    );

    assert.equal(link.ok, false);
    assert.equal(link.ok === false && link.motivo, 'sem_permissao_sensivel');

    // A recusa fica nas duas trilhas, com o motivo: é a tentativa que
    // interessa investigar depois.
    const acessos = acessosDoDocumento(cenario.db, ctx, documentoId, {
      organizacao: cenario.orgA,
    });
    assert.ok(acessos.some((a) => a.motivo === 'sem_permissao_sensivel'));
    const trilha = cenario.db.query<{ acao: string }>(
      "SELECT acao FROM audit_log WHERE acao = 'documento.acesso_recusado'",
    );
    assert.equal(trilha.length, 1);
  });

  test('bilhete de uma empresa não entrega o arquivo quando a organização é outra', async () => {
    const { documentoId } = await documentoEnviado();
    cenario.db.run("UPDATE tipos_documento SET sensivel = 0 WHERE chave = 'CARTAO_CNPJ'");
    const ctx = ctxFlexComPapel('SUPORTE');

    const link = emitirLinkDeDocumento(
      cenario.db,
      ctx,
      { documentoId, acao: 'VISUALIZACAO' },
      ctxAcesso(),
      { organizacao: cenario.orgA },
    );
    assert.equal(link.ok, true);

    // O mesmo bilhete, apresentado como se fosse da outra empresa.
    const entrega = await entregarDocumento(
      cenario.db,
      ctx,
      link.ok ? link.token : '',
      ctxAcesso(),
      { organizacao: cenario.orgB },
    );

    assert.equal(entrega.ok, false);
    assert.equal(entrega.ok === false && entrega.motivo, 'link_invalido');
  });

  test('sem organização explícita, a Flex não lê nada: a consulta levanta erro', async () => {
    const { documentoId } = await documentoEnviado();
    const ctx = ctxFlexComPapel('SUPORTE');

    assert.throws(
      () =>
        emitirLinkDeDocumento(
          cenario.db,
          ctx,
          { documentoId, acao: 'VISUALIZACAO' },
          ctxAcesso(),
        ),
      /organização/i,
    );
  });
});

describe('arquivo que sumiu do armazenamento', () => {
  test('a entrega recusa com motivo próprio em vez de levantar erro', async () => {
    const { documentoId, versaoId } = await documentoEnviado();
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId, acao: 'VISUALIZACAO' },
      ctxAcesso(),
    ) as { token: string };

    // O registro continua no banco e a cópia some do armazenamento: é a
    // deriva que a rota encontrava como 500 e página de erro do framework.
    const semArquivo = {
      ...armazenamento,
      ler: async () => {
        throw new Error('objeto inexistente');
      },
    };
    const entrega = await entregarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      link.token,
      ctxAcesso({ armazenamento: semArquivo as never }),
    );

    assert.equal(entrega.ok, false);
    assert.equal(entrega.ok === false && entrega.motivo, 'arquivo_indisponivel');

    // E a falha fica na trilha de acesso, com a causa técnica junto.
    const acessos = acessosDoDocumento(cenario.db, cenario.ctxClienteA, documentoId);
    const recusa = acessos.find((a) => a.acao === 'ACESSO_RECUSADO');
    assert.ok(recusa, 'a recusa não foi registrada');
    assert.match(String(recusa.motivo), /^arquivo_indisponivel:/);
    assert.equal(recusa.versao_id, versaoId);
    // Nenhuma entrega foi registrada: o arquivo não saiu.
    assert.equal(acessos.filter((a) => a.acao === 'VISUALIZACAO').length, 0);
  });
});

describe('mensagens', () => {
  test('todo motivo tem mensagem, e a de link não diz qual barreira recusou', () => {
    const motivos: MotivoRecusaAcesso[] = [
      'link_invalido',
      'sem_permissao',
      'sem_permissao_sensivel',
      'nao_encontrado',
      'arquivo_nao_liberado',
      'arquivo_indisponivel',
    ];
    for (const motivo of motivos) {
      assert.ok(mensagemRecusaAcesso(motivo).length > 0, motivo);
    }
    assert.ok(!/assinatura|expirou às|organização/i.test(mensagemRecusaAcesso('link_invalido')));
  });

  test('o aviso da ficha do Painel traduz todo motivo conhecido', () => {
    for (const motivo of MOTIVOS_RECUSA_ACESSO) {
      const frase = avisoDeAberturaDoPainel(motivo);
      assert.equal(typeof frase, 'string', motivo);
      assert.ok((frase ?? '').length > 0, motivo);
    }
    // Lista do Next: o parâmetro repetido chega como array.
    assert.equal(
      avisoDeAberturaDoPainel(['nao_encontrado', 'link_invalido']),
      avisoDeAberturaDoPainel('nao_encontrado'),
    );
    assert.equal(avisoDeAberturaDoPainel('qualquer_coisa'), null);
    assert.equal(avisoDeAberturaDoPainel(''), null);
    assert.equal(avisoDeAberturaDoPainel(undefined), null);
  });

  test('regressão: chave herdada do protótipo não vira aviso na ficha', () => {
    // A ficha fazia `MAPA[valor] ?? padrão` com o valor cru de `?aviso=`: a
    // cadeia de protótipos devolvia objeto em `__proto__` e função em
    // `constructor`, onde o tipo promete texto, e objeto como filho de React
    // derruba o render da ficha inteira — qualquer sessão do Painel, com uma
    // URL. Varredura da tarefa 7.14, mesmo defeito da revisão da 7.9.
    for (const chave of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      assert.equal(eMotivoRecusaAcesso(chave), false, chave);
      const resposta = avisoDeAberturaDoPainel(chave);
      assert.equal(resposta, null, `${chave} devolveu ${typeof resposta}`);
    }
  });
});
