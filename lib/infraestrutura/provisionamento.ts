/**
 * A ordem de provisionamento: da mudança aprovada para a porta do provedor
 * (seções 5.6, 6.7, 6.9 e 9; tarefa 6.9).
 *
 * ---------------------------------------------------------------------------
 * O que este módulo garante
 * ---------------------------------------------------------------------------
 * 1. **Nenhuma ordem sem autorização.** A lista de `requisitosDaExecucao` tem
 *    de estar vazia e a mudança tem de estar em `EXECUTANDO` ou `CONCLUIDA`.
 *    A conferência existe em três lugares de propósito: aqui, dentro da porta
 *    (`exigirAutorizacao`) e no gatilho de `029_provisionamento.sql`. É a regra
 *    "nenhum upgrade de infraestrutura executado sem validação", e regra que
 *    não se negocia não mora em um lugar só.
 * 2. **Nada é dado por aplicado.** O que fica gravado é a resposta da porta:
 *    com o adaptador `dev`, `SIMULADO` e `realiza_operacao_real = 0`. A tela lê
 *    daí, então ela nunca afirma que um ambiente mudou sem ter mudado.
 * 3. **Guarda própria e recorte por empresa** em cada função exportada (D-250,
 *    D-252): `infra.aprovar` em sessão da Flex para enviar, `infra.ler` para
 *    consultar, e `organization_id` no WHERE de toda consulta.
 * 4. **Trilha na mesma transação da escrita.** A chamada ao provedor é a única
 *    coisa fora da transação — ela é de rede, e manter transação aberta
 *    esperando rede trava o banco. O par (linha de ordem + auditoria) grava
 *    junto, depois da resposta.
 */
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { log } from '../log.ts';
import {
  ProvisionamentoSemAutorizacaoError,
  portaCloud,
  type OperacaoCloud,
  type OrdemDeProvisionamento,
  type PortaCloud,
  type RespostaDeProvisionamento,
} from '../integracoes/cloud/index.ts';
import { requisitosDaExecucao, type SolicitacaoDeMudanca } from './solicitacoes-tipos.ts';

export const PERMISSAO_ORDENAR: ChavePermissao = 'infra.aprovar';
export const PERMISSAO_LER_ORDEM: ChavePermissao = 'infra.ler';

export const ENTIDADE_PROVISIONAMENTO = 'infraestrutura_provisionamento';
export const ACAO_ORDEM = 'infraestrutura.provisionamento.ordenado';

/** Teto da lista de ordens de uma mudança. Rede contra consulta sem fim. */
export const TETO_ORDENS = 50;

export type Escrita = { ator: Ator; origem: Origem };

/** Uma ordem como as telas a leem. */
export type OrdemRegistrada = {
  id: string;
  solicitacaoId: string;
  ambienteId: string | null;
  operacao: OperacaoCloud;
  adaptador: string;
  realizaOperacaoReal: boolean;
  status: 'SIMULADO' | 'APLICADO' | 'FALHOU';
  detalhe: string | null;
  mensagemErro: string | null;
  solicitadoPorNome: string;
  criadoEm: string;
};

export type ResultadoOrdem =
  | { ok: true; ordem: OrdemRegistrada }
  | {
      ok: false;
      motivo: 'inexistente' | 'nao_autorizada' | 'sem_ambiente' | 'porta_indisponivel';
      frase: string;
    };

/**
 * A operação que o provedor receberia, derivada do tipo da mudança.
 *
 * `MANUTENCAO` é o destino de pedido que não mexe em capacidade — e também o
 * padrão conservador: pedir manutenção não cria nem destrói recurso.
 */
export function operacaoDaMudanca(solicitacao: Pick<SolicitacaoDeMudanca, 'tipo'>): OperacaoCloud {
  if (solicitacao.tipo === 'UPGRADE' || solicitacao.tipo === 'DOWNGRADE') return 'REDIMENSIONAR';
  if (solicitacao.tipo === 'MIGRACAO') return 'MIGRAR';
  return 'MANUTENCAO';
}

type LinhaOrdem = {
  id: string;
  change_request_id: string;
  environment_id: string | null;
  operacao: OperacaoCloud;
  adaptador: string;
  realiza_operacao_real: number;
  status: 'SIMULADO' | 'APLICADO' | 'FALHOU';
  detalhe: string | null;
  mensagem_erro: string | null;
  solicitado_por_nome: string;
  criado_em: string;
};

function deLinha(l: LinhaOrdem): OrdemRegistrada {
  return {
    id: l.id,
    solicitacaoId: l.change_request_id,
    ambienteId: l.environment_id,
    operacao: l.operacao,
    adaptador: l.adaptador,
    realizaOperacaoReal: l.realiza_operacao_real === 1,
    status: l.status,
    detalhe: l.detalhe,
    mensagemErro: l.mensagem_erro,
    solicitadoPorNome: l.solicitado_por_nome,
    criadoEm: l.criado_em,
  };
}

const SELECT_ORDEM = `
  SELECT id, change_request_id, environment_id, operacao, adaptador,
         realiza_operacao_real, status, detalhe, mensagem_erro,
         solicitado_por_nome, criado_em
    FROM provisionamentos`;

/**
 * As ordens de uma mudança, da mais recente para a mais antiga.
 *
 * Guarda própria: `infra.ler`, a mesma chave do inventário. Serve às duas áreas
 * — a Central mostra ao cliente o que foi pedido ao provedor, o Painel mostra à
 * equipe —, por isso o escopo vem de `escopoDeDados`: cliente só vê a própria
 * empresa, e a equipe da Flex tem de dizer de qual empresa fala.
 */
export function ordensDaMudanca(
  db: Banco,
  ctx: Contexto,
  solicitacaoId: string,
  organizacao?: string,
): OrdemRegistrada[] {
  exigirPermissao(ctx, PERMISSAO_LER_ORDEM);
  const organizationId = escopoDeDados(ctx, organizacao);
  const linhas = db.query<LinhaOrdem>(
    `${SELECT_ORDEM}
      WHERE change_request_id = ? AND organization_id = ?
      ORDER BY criado_em DESC, id DESC
      LIMIT ?`,
    [solicitacaoId, organizationId, TETO_ORDENS],
  );
  return linhas.map(deLinha);
}

/**
 * A ordem mais recente de cada mudança de uma lista, para a fila do Painel.
 *
 * Uma consulta e não uma por linha: a fila mostra até `TETO_MUDANCAS` pedidos,
 * e perguntar por pedido faria a tela abrir dezenas de consultas. O par
 * (pedido, empresa) entra no WHERE junto — a empresa vem de cada item que
 * `filaDeMudancas` já recortou, nunca do formulário —, de modo que uma
 * solicitação de outra empresa não casa nem por id adivinhado (D-252).
 */
export function ultimasOrdensDaFila(
  db: Banco,
  ctx: Contexto,
  chaves: readonly { id: string; organizationId: string }[],
): Map<string, OrdemRegistrada> {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LER_ORDEM);
  const mapa = new Map<string, OrdemRegistrada>();
  if (chaves.length === 0) return mapa;

  const pares = chaves.slice(0, TETO_ORDENS * 4);
  const condicao = pares
    .map(() => '(change_request_id = ? AND organization_id = ?)')
    .join(' OR ');
  const parametros = pares.flatMap((c) => [c.id, c.organizationId]);

  const linhas = db.query<LinhaOrdem>(
    `${SELECT_ORDEM}
      WHERE ${condicao}
      ORDER BY criado_em DESC, id DESC`,
    parametros,
  );
  for (const linha of linhas) {
    // A primeira de cada pedido é a mais recente, pela ordenação.
    if (!mapa.has(linha.change_request_id)) mapa.set(linha.change_request_id, deLinha(linha));
  }
  return mapa;
}

/** O provedor está contratado e aplica de verdade? A tela pergunta para não mentir. */
export function provedorContratado(): boolean {
  // A porta recusa subir fora do desenvolvimento local e com adaptador
  // desconhecido, e isso é resposta, não falha da tela: sem porta de pé não há
  // provedor contratado. Sem este laço a fila da 6.8 respondia 500 em qualquer
  // ambiente que não fosse localhost (achado do portão da fase 6).
  try {
    const porta = portaCloud();
    return porta.ativo && porta.realizaOperacaoReal;
  } catch {
    return false;
  }
}

type LinhaAmbiente = {
  id: string;
  provedor: string | null;
  regiao: string | null;
  instancia_identificador: string | null;
};

/**
 * Envia a ordem da mudança ao provedor e registra o que voltou.
 *
 * Chamada depois de a mudança entrar em `EXECUTANDO`: o estado é o que prova a
 * autorização, e ele só muda com a lista de requisitos vazia. A ordem não
 * decide nada — ela registra.
 */
export async function ordenarProvisionamento(
  db: Banco,
  ctx: Contexto,
  solicitacaoId: string,
  organizacao: string | undefined,
  escrita: Escrita,
  agora = new Date(),
): Promise<ResultadoOrdem> {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_ORDENAR);
  const organizationId = escopoDeDados(ctx, organizacao);

  // Leitura própria, com `organization_id` no WHERE: a autorização é lida do
  // banco, nunca recebida de quem chama.
  const linha = db.one<{
    id: string;
    environment_id: string | null;
    tipo: SolicitacaoDeMudanca['tipo'];
    status: SolicitacaoDeMudanca['status'];
    escopo: string;
    cobranca_da_flex: number;
    preco_centavos: number | null;
    proporcional_centavos: number | null;
    validado_tecnicamente_em: string | null;
    aprovado_em: string | null;
    aceito_em: string | null;
    risco_indisponibilidade: number;
    janela_manutencao_id: string | null;
    politica_backup: string | null;
    agendado_para: string | null;
  }>(
    `SELECT id, environment_id, tipo, status, escopo, cobranca_da_flex, preco_centavos,
            proporcional_centavos, validado_tecnicamente_em, aprovado_em, aceito_em,
            risco_indisponibilidade, janela_manutencao_id, politica_backup, agendado_para
       FROM change_requests
      WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [solicitacaoId, organizationId],
  );
  if (!linha) {
    return { ok: false, motivo: 'inexistente', frase: 'Este pedido não existe mais.' };
  }

  const solicitacao = {
    tipo: linha.tipo,
    status: linha.status,
    cobrancaDaFlex: linha.cobranca_da_flex === 1,
    precoCentavos: linha.preco_centavos,
    proporcionalCentavos: linha.proporcional_centavos,
    validadoTecnicamenteEm: linha.validado_tecnicamente_em,
    aprovadoEm: linha.aprovado_em,
    aceitoEm: linha.aceito_em,
    riscoIndisponibilidade: linha.risco_indisponibilidade === 1,
    janelaManutencaoId: linha.janela_manutencao_id,
    politicaBackup: linha.politica_backup,
    agendadoPara: linha.agendado_para,
  } as SolicitacaoDeMudanca;

  const pendentes = requisitosDaExecucao(solicitacao);
  const emExecucao = linha.status === 'EXECUTANDO' || linha.status === 'CONCLUIDA';
  if (pendentes.length > 0 || !emExecucao) {
    return {
      ok: false,
      motivo: 'nao_autorizada',
      frase:
        'Nenhuma ordem foi enviada ao provedor: esta mudança ainda não está autorizada a executar.',
    };
  }

  const ambiente = linha.environment_id
    ? db.one<LinhaAmbiente>(
        `SELECT id, provedor, regiao, instancia_identificador
           FROM environments
          WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
        [linha.environment_id, organizationId],
      )
    : null;
  if (!ambiente) {
    return {
      ok: false,
      motivo: 'sem_ambiente',
      frase:
        'Este pedido não aponta para um ambiente registrado, então não há o que pedir ao provedor. ' +
        'Registre o ambiente no inventário e ordene de novo.',
    };
  }

  const ordem: OrdemDeProvisionamento = {
    operacao: operacaoDaMudanca(solicitacao),
    ambiente: {
      id: ambiente.id,
      provedor: ambiente.provedor,
      regiao: ambiente.regiao,
      instanciaIdentificador: ambiente.instancia_identificador,
    },
    escopo: linha.escopo,
    autorizacao: {
      solicitacaoId: linha.id,
      requisitosPendentes: pendentes,
      riscoIndisponibilidade: solicitacao.riscoIndisponibilidade,
      janelaManutencaoId: solicitacao.janelaManutencaoId,
      politicaBackup: solicitacao.politicaBackup,
    },
  };

  // A porta é montada **antes** do try, e não lá dentro: montar é o que falha
  // quando `CLOUD_ADAPTADOR` aponta para adaptador inexistente ou quando o
  // adaptador `dev` sobe em produção, e um `catch` que pedisse a porta de novo
  // lançaria de dentro do próprio tratamento — a mudança ficava EXECUTANDO sem
  // linha nem trilha, com o erro cru subindo pela tela (achado da revisão).
  let porta: PortaCloud;
  try {
    porta = portaCloud();
  } catch (erro) {
    return {
      ok: false,
      motivo: 'porta_indisponivel',
      frase:
        'A integração com o provedor não está configurada, então nenhuma ordem foi enviada. ' +
        'A execução segue registrada; avise quem cuida da configuração do ambiente.',
    };
  }

  // Fora da transação: é chamada de rede. O que o provedor responder — inclusive
  // falha — é o que fica gravado logo abaixo.
  let resposta: RespostaDeProvisionamento;
  try {
    resposta = await porta.aplicar(ordem);
  } catch (erro) {
    if (erro instanceof ProvisionamentoSemAutorizacaoError) {
      // A porta recusou o que esta função já tinha conferido: dois guardas
      // discordando é defeito, não estado de negócio. Nada é gravado.
      return { ok: false, motivo: 'nao_autorizada', frase: erro.message };
    }
    // A mensagem do provedor **não** vai para a coluna: ela é lida pelo cliente
    // em `ordensDaMudanca`, e erro de SDK costuma trazer URL e credencial da
    // Flex (seção 9: nada de dado interno exposto sem filtragem). O detalhe
    // técnico fica no log do servidor, que é onde se investiga.
    const nome = erro instanceof Error ? erro.name : 'Erro';
    log.error('cloud.ordem.falhou', {
      solicitacao: linha.id,
      adaptador: porta.adaptador,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    resposta = {
      adaptador: porta.adaptador,
      realizaOperacaoReal: porta.realizaOperacaoReal,
      status: 'FALHOU',
      detalhe: 'A ordem foi recusada pelo provedor ou não chegou até ele.',
      mensagemErro: `O provedor não concluiu a operação (${nome}). O detalhe técnico está no log do servidor.`,
    };
  }

  const id = novoId('prv');
  const iso = agora.toISOString();

  db.transacao(() => {
    db.run(
      `INSERT INTO provisionamentos
         (id, organization_id, change_request_id, environment_id, operacao, adaptador,
          realiza_operacao_real, status, detalhe, mensagem_erro,
          solicitado_por, solicitado_por_nome, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        organizationId,
        linha.id,
        ambiente.id,
        ordem.operacao,
        resposta.adaptador,
        resposta.realizaOperacaoReal ? 1 : 0,
        resposta.status,
        resposta.detalhe,
        resposta.mensagemErro,
        ctx.userId,
        escrita.ator.nome ?? '—',
        iso,
      ],
    );

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId,
        acao: ACAO_ORDEM,
        entidade: ENTIDADE_PROVISIONAMENTO,
        entidadeId: id,
        campo: 'status',
        valorAnterior: null,
        valorNovo: resposta.status,
        detalhe: {
          solicitacao: linha.id,
          ambiente: ambiente.id,
          operacao: ordem.operacao,
          adaptador: resposta.adaptador,
          realizaOperacaoReal: resposta.realizaOperacaoReal,
        },
      },
      agora,
    );
  });

  return {
    ok: true,
    ordem: {
      id,
      solicitacaoId: linha.id,
      ambienteId: ambiente.id,
      operacao: ordem.operacao,
      adaptador: resposta.adaptador,
      realizaOperacaoReal: resposta.realizaOperacaoReal,
      status: resposta.status,
      detalhe: resposta.detalhe,
      mensagemErro: resposta.mensagemErro,
      solicitadoPorNome: escrita.ator.nome ?? '—',
      criadoEm: iso,
    },
  };
}
