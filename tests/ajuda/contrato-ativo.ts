/**
 * Um contrato `ATIVO` montado pelo caminho real, para testes de outros módulos.
 *
 * Nasceu da correção do portão da fase 4: o acesso ao sistema de leilões passou
 * a exigir contrato vigente, e os testes que fabricavam `organizations.status =
 * 'ATIVO'` por SQL direto passavam pelo motivo errado — `mudarStatusCliente`
 * nunca consultou `contratos`. Fabricar a linha de `contratos` por SQL também
 * não serve: `trg_contratos_status_exige_evidencia` cobra o aceite e o início
 * de vigência, e inventar essa evidência à mão é inventar a prova que o teste
 * deveria colher. Então aqui o contrato nasce do ciclo da fase 3: proposta
 * aceita, convertida, apresentada e aceita pelo representante legal.
 */
import assert from 'node:assert/strict';
import { ctxComPapel, T0, type Cenario } from './cenario.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import type { PortaArmazenamento } from '../../lib/integracoes/armazenamento/index.ts';
import { converterPropostaEmContrato } from '../../lib/contratos/conversao.ts';
import { abrirVersaoDoContrato } from '../../lib/contratos/aditivo.ts';
import { enviarContrato, registrarAceitePeloPainel } from '../../lib/contratos/formalizacao.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../../lib/propostas/ciclo.ts';
import { adicionarItem, criarProposta, definirCondicoes } from '../../lib/propostas/montagem.ts';

const AGORA = T0.toISOString();

const CONDICOES = {
  prazoMeses: 24,
  fidelidadeMeses: 12,
  periodicidade: 'MENSAL' as const,
  diaVencimento: 10,
  condicoesPagamento: 'Boleto.',
  indiceReajuste: 'IPCA' as const,
  reajustePeriodicidadeMeses: 12,
  escopo: 'Plataforma de leilões judiciais.',
  observacoes: 'Implantação conforme cronograma.',
};

/**
 * O representante legal da empresa, um por banco e por empresa.
 *
 * Um, e não um por chamada: `ctxComPapel` insere o usuário sem conferir se ele
 * já existe, e a segunda inserção bate na chave única de e-mail.
 */
const LEGAIS = new WeakMap<object, Map<string, Contexto>>();

export function representanteLegalDa(c: Cenario, organizacao: string): string {
  let porEmpresa = LEGAIS.get(c.db as object);
  if (!porEmpresa) {
    porEmpresa = new Map();
    LEGAIS.set(c.db as object, porEmpresa);
  }
  let ctx = porEmpresa.get(organizacao);
  if (!ctx) {
    // O sufixo é a organização: sem ele, o representante de Beta nasceria com o
    // mesmo e-mail do de Alfa e bateria na chave única de `users.email` — o que
    // impedia um teste de montar contrato ativo nas **duas** empresas do
    // cenário (achado da tarefa 5.4).
    ctx = ctxComPapel(c.db, 'CLIENTE_REPRESENTANTE_LEGAL', organizacao, {
      sufixo: organizacao,
    });
    porEmpresa.set(organizacao, ctx);
  }
  if (!ctx.userId) throw new Error('contexto de teste sem usuário');
  return ctx.userId;
}

function comLead(c: Cenario, organizacao: string, leadId: string, cnpj: string): void {
  if (c.db.query<{ id: string }>('SELECT id FROM leads WHERE id = ?', [leadId]).length > 0) return;
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        motivo_perda_id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'NEGOCIACAO', ?, ?, NULL, 'Empresa de teste Ltda', ?, ?, ?)`,
    [leadId, organizacao, `FX-2026-${leadId.toUpperCase()}`, AGORA, AGORA, cnpj, AGORA, AGORA],
  );
}

/**
 * Deixa a empresa com um contrato `ATIVO` e devolve os ids.
 *
 * `armazenamento` é obrigatório porque a apresentação do contrato gera o PDF
 * que a versão congela; quem chama já tem o seu, de uma pasta temporária.
 */
export async function comContratoVigente(
  c: Cenario,
  armazenamento: PortaArmazenamento,
  opcoes: {
    organizacao?: string;
    leadId?: string;
    cnpj?: string;
    base?: Date;
    /**
     * A mensalidade do contrato, em centavos.
     *
     * Existe para o teste de isolamento financeiro (5.15): com o mesmo valor
     * nas duas empresas, a superfície de dinheiro fica sem agulha — leitura que
     * devolve só valor e estado passaria na varredura mesmo lendo a empresa
     * errada. Quem não precisa de valor distinto não passa nada.
     */
    mensalidadeCentavos?: number;
    /** A descrição do item da proposta, pela mesma razão do valor. */
    descricaoDoItem?: string;
  } = {},
): Promise<{ contratoId: string; versaoId: string }> {
  const organizacao = opcoes.organizacao ?? 'org_a';
  const leadId = opcoes.leadId ?? `led_ctr_${organizacao}`;
  const cnpj =
    opcoes.cnpj ?? (organizacao === 'org_a' ? '11111111000191' : '22222222000192');
  const base = opcoes.base ?? new Date(T0.getTime() + 5 * 60_000);
  const ator = {
    tipo: 'USUARIO' as const,
    userId: c.ctxFlex.userId ?? 'usr_f',
    nome: 'Equipe Flex',
    email: 'caio@flex.test',
  };
  const origem = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
  const passo = (minutos: number) => ({
    ator,
    origem,
    agora: new Date(base.getTime() + minutos * 60_000),
    armazenamento,
  });

  comLead(c, organizacao, leadId, cnpj);

  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Plataforma de leilões', leadId },
    passo(0),
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');
  const propostaId = criada.propostaId;

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId, ...CONDICOES, validaAte: '2027-12-31' },
    passo(1),
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId,
      categoria: 'MENSALIDADE' as const,
      recorrencia: 'MENSAL' as const,
      descricao: opcoes.descricaoDoItem ?? 'Mensalidade da plataforma',
      valorUnitarioCentavos: opcoes.mensalidadeCentavos ?? 250_000,
    },
    passo(2),
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envioProposta = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId },
    passo(3),
  );
  assert.equal(envioProposta.ok, true, JSON.stringify(envioProposta));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId, decisao: 'ACEITA' },
    passo(4),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const conversao = converterPropostaEmContrato(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId },
    passo(5),
  );
  assert.equal(conversao.ok, true, JSON.stringify(conversao));
  if (!conversao.ok) throw new Error('inalcançável');

  const envio = await enviarContrato(
    c.db,
    c.ctxFlex,
    { organizacao, contratoId: conversao.contratoId },
    passo(6),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  const aceite = registrarAceitePeloPainel(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      contratoId: conversao.contratoId,
      aceitanteUserId: representanteLegalDa(c, organizacao),
    },
    passo(7),
  );
  assert.equal(aceite.ok, true, JSON.stringify(aceite));

  return { contratoId: conversao.contratoId, versaoId: conversao.versaoId };
}

/**
 * Abre um aditivo sobre contrato vigente e o apresenta à empresa, sem aceite.
 *
 * É o estado que a revisão da 5.3 mostrou ser perigoso: a versão nova é a
 * `atual`, já congelada, e o contrato segue `ATIVO` — quem derivar condição de
 * cobrança da versão atual cobra por uma condição que ninguém aceitou. Aqui o
 * aceite fica de fora de propósito; quem quiser o aditivo em vigor chama
 * `aceitarAditivo` depois.
 */
export async function comAditivoApresentado(
  c: Cenario,
  armazenamento: PortaArmazenamento,
  contratoId: string,
  opcoes: { organizacao?: string; valorMensalCentavos?: number; diaVencimento?: number } = {},
): Promise<{ versaoId: string; propostaId: string }> {
  const organizacao = opcoes.organizacao ?? 'org_a';
  const base = new Date(T0.getTime() + 24 * 60 * 60_000);
  const ator = {
    tipo: 'USUARIO' as const,
    userId: c.ctxFlex.userId ?? 'usr_f',
    nome: 'Equipe Flex',
    email: 'caio@flex.test',
  };
  const origem = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
  const passo = (minutos: number) => ({
    ator,
    origem,
    agora: new Date(base.getTime() + minutos * 60_000),
    armazenamento,
  });

  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Ampliação de escopo', leadId: `led_ctr_${organizacao}` },
    passo(0),
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');
  const propostaId = criada.propostaId;

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId,
      ...CONDICOES,
      diaVencimento: opcoes.diaVencimento ?? 25,
      validaAte: '2027-12-31',
    },
    passo(1),
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId,
      categoria: 'MENSALIDADE' as const,
      recorrencia: 'MENSAL' as const,
      descricao: 'Mensalidade com os módulos novos',
      valorUnitarioCentavos: opcoes.valorMensalCentavos ?? 900_000,
    },
    passo(2),
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envioProposta = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId },
    passo(3),
  );
  assert.equal(envioProposta.ok, true, JSON.stringify(envioProposta));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId, decisao: 'ACEITA' },
    passo(4),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const aberta = abrirVersaoDoContrato(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      contratoId,
      tipo: 'ADITIVO' as const,
      propostaId,
      alteracaoResumo: 'Inclui os módulos novos e ajusta a mensalidade.',
    },
    passo(5),
  );
  assert.equal(aberta.ok, true, JSON.stringify(aberta));
  if (!aberta.ok) throw new Error('inalcançável');

  const envio = await enviarContrato(c.db, c.ctxFlex, { organizacao, contratoId }, passo(6));
  assert.equal(envio.ok, true, JSON.stringify(envio));

  return { versaoId: aberta.versaoId, propostaId };
}

/** Registra o aceite da versão corrente do contrato, pelo Painel. */
export function aceitarAditivo(
  c: Cenario,
  contratoId: string,
  opcoes: { organizacao?: string } = {},
): void {
  const organizacao = opcoes.organizacao ?? 'org_a';
  const aceite = registrarAceitePeloPainel(
    c.db,
    c.ctxFlex,
    { organizacao, contratoId, aceitanteUserId: representanteLegalDa(c, organizacao) },
    {
      ator: {
        tipo: 'USUARIO' as const,
        userId: c.ctxFlex.userId ?? 'usr_f',
        nome: 'Equipe Flex',
        email: 'caio@flex.test',
      },
      origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
      agora: new Date(T0.getTime() + 25 * 60 * 60_000),
    },
  );
  assert.equal(aceite.ok, true, JSON.stringify(aceite));
}
