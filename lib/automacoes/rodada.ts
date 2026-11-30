/**
 * A porta de execução das automações (seção 6.10; tarefa 7.10).
 *
 * Uma função, uma rodada. Não há cron aqui, nem laço, nem `setInterval`: quem
 * chama é `scripts/rodada-automacoes.ts`, e qual agendador roda esse comando, em
 * que janela e com que frequência é decisão humana — está em "Pendências
 * humanas", como a rodada de cobrança da fase 5.
 *
 * ---------------------------------------------------------------------------
 * O que a rodada garante
 * ---------------------------------------------------------------------------
 *  1. **Idempotência.** Rodar duas vezes no mesmo dia não duplica aviso, e
 *     rodar todo dia durante o mês também não. A garantia é do banco:
 *     `notificacoes.chave_idempotencia` é UNIQUE (migração 107) e a chave é
 *     determinística — `<automacao>:<entidade>:<entidade_id>:<janela>`, com
 *     empresa e destinatário no prefixo que `notificar` acrescenta. Não há
 *     conferência em memória, que é o que falharia com duas rodadas ao mesmo
 *     tempo;
 *  2. **recorte por empresa.** O aviso nasce com a empresa da linha de origem e
 *     só alcança quem tem vínculo ativo com ela (`destinatarios.ts`). A rodada
 *     nunca passa empresa de um aviso para a busca de destinatário de outro;
 *  3. **opt-out respeitado.** A rodada não manda e-mail nem WhatsApp: ela cria
 *     a notificação e chama o despacho da 7.7, que é quem lê a preferência da
 *     pessoa. Automação que mandasse e-mail por conta própria passaria por fora
 *     do opt-out dela;
 *  4. **extrato.** Cada execução de cada automação deixa uma linha em
 *     `automacao_rodadas` com os contadores, e dois eventos de auditoria com
 *     ator `SISTEMA` — a abertura e o fechamento, cada um na transação da sua
 *     escrita. Quando um aviso não chega, "a rodada rodou?" tem resposta mesmo
 *     que a rodada tenha morrido no meio;
 *
 * ---------------------------------------------------------------------------
 * Uma automação quebrada não derruba as outras
 * ---------------------------------------------------------------------------
 * O `try` é por automação e por aviso, com uma exceção deliberada: falha ao
 * gravar a **trilha da abertura** sobe e aborta a rodada inteira. Rodada que
 * não consegue se registrar não deve correr às escondidas, e o lugar de decidir
 * isso não é dentro de um `catch` por automação (seção 8).
 *
 * Fora dela, erro ao avaliar a regra fecha aquela rodada com `falhas` e
 * `erro`, e a próxima automação começa normalmente — o
 * oposto de uma exceção que sobe e deixa três automações sem rodar por causa de
 * uma linha estranha em uma delas. Erro no despacho não desfaz a notificação: o
 * aviso interno (o sino) é o canal que não depende de fornecedor nenhum, e
 * apagá-lo porque o e-mail falhou tiraria da pessoa a única cópia do recado.
 *
 * Aviso que volta como repetido não entra na lista de despacho: quem o criou é
 * quem despacha. Se aquela rodada morreu entre o COMMIT e o despacho, o aviso
 * interno está lá e o canal externo sai na rodada seguinte — é a lacuna
 * conhecida, e a alternativa (despachar aviso de outro) duplicaria e-mail.
 */
import { ATOR_SISTEMA, ORIGEM_SISTEMA, registrarEvento } from '../auditoria.ts';
import type { Banco } from '../db/driver.ts';
import { dataDoDia } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import { log } from '../log.ts';
import { despacharNotificacao } from '../notificacoes/envio.ts';
import {
  NotificacaoInvalidaError,
  avisoExistente,
  notificar,
} from '../notificacoes/notificacoes.ts';
import { AUTOMACOES, chaveDoAviso, descricaoDaAutomacao, type ChaveAutomacao } from './catalogo.ts';
import { destinatariosComResponsavel } from './destinatarios.ts';
import { REGRAS, type AvisoDevido } from './regras.ts';

export type ResumoAutomacao = {
  automacao: ChaveAutomacao;
  rodadaId: string;
  /** Condições devidas que a regra achou. */
  avaliados: number;
  /** Avisos criados agora. */
  notificados: number;
  /** Avisos que a chave de idempotência já cobria. */
  repetidos: number;
  /** Condição devida sem ninguém a avisar. Lacuna de cadastro, não falha. */
  semDestinatario: number;
  falhas: number;
  erro: string | null;
};

export type ResumoDasAutomacoes = {
  /** O dia civil de Brasília que a rodada avaliou. */
  dia: string;
  porAutomacao: ResumoAutomacao[];
};

export type OpcoesDaRodada = {
  agora?: Date;
  /** Roda só estas automações. Padrão: todas, na ordem do catálogo. */
  somente?: readonly ChaveAutomacao[];
  /**
   * Despachar pelos canais externos? Padrão `true`.
   *
   * `false` cria só o aviso interno (o sino). Serve ao teste que mede regra e
   * idempotência sem passar por adaptador de e-mail, e a uma rodada de
   * verificação em ambiente sem fornecedor configurado.
   */
  despachar?: boolean;
};

function mensagemDoErro(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}

/**
 * O aviso que não conseguimos gravar já está no banco, posto por outra rodada?
 *
 * `notificar` confere a chave antes de inserir, mas conferir e inserir são dois
 * passos: duas rodadas na mesma janela passam as duas pela conferência e só a
 * primeira grava. A segunda falha — e o erro que ela recebe depende de onde o
 * SQLite a pegou: `UNIQUE constraint failed` quando a escrita chegou ao índice,
 * e `database is locked` (`SQLITE_BUSY_SNAPSHOT`, imediato, que `busy_timeout`
 * não espera) quando a transação já havia lido antes de escrever — que é o caso
 * normal, porque `notificar` confere vínculo e chave antes do INSERT.
 *
 * Por isso a pergunta não é "qual foi a mensagem", e sim "o aviso existe
 * agora": a transação que falhou rolou atrás, logo esta leitura abre snapshot
 * novo e vê a linha que a outra rodada confirmou. Uma regra só cobre os dois
 * erros, e o extrato deixa de depender de qual deles o banco escolheu. Contar
 * isso como falha deixaria o extrato dizendo "a rodada falhou" justamente no
 * caso em que o aviso saiu exatamente uma vez.
 *
 * Erro de validação do domínio nunca passa por aqui: ele acontece antes de
 * qualquer escrita e é defeito de verdade, mesmo que exista aviso com a chave.
 */
function foiOutraRodadaQueGravou(
  db: Banco,
  erro: unknown,
  chave: string,
  destinatarioUserId: string,
  organizationId: string | null,
): boolean {
  if (erro instanceof NotificacaoInvalidaError) return false;
  return (
    avisoExistente(db, {
      chaveIdempotencia: chave,
      destinatarioUserId,
      organizationId,
    }) !== null
  );
}

/**
 * Cria o aviso para cada destinatário e devolve o que aconteceu.
 *
 * A notificação nasce **dentro de uma transação**, uma por destinatário: a
 * criação é uma escrita só, e agrupar os destinatários numa transação única
 * faria o erro de um cancelar os avisos dos outros.
 */
function criarAvisos(
  db: Banco,
  aviso: AvisoDevido,
  agora: Date,
): { criados: { id: string }[]; repetidos: number; semDestinatario: boolean; falhas: string[] } {
  const { permissao } = descricaoDaAutomacao(aviso.automacao);
  const destinatarios = destinatariosComResponsavel(
    db,
    aviso.organizationId,
    permissao,
    aviso.responsavelUserId ?? null,
  );
  if (destinatarios.length === 0) {
    return { criados: [], repetidos: 0, semDestinatario: true, falhas: [] };
  }

  const chave = chaveDoAviso(aviso.automacao, aviso.entidade, aviso.entidadeId, aviso.janela);
  const criados: { id: string }[] = [];
  const falhas: string[] = [];
  let repetidos = 0;

  for (const destinatarioUserId of destinatarios) {
    try {
      const resultado = db.transacao(() =>
        notificar(
          db,
          {
            tipo: aviso.tipo,
            destinatarioUserId,
            organizationId: aviso.organizationId,
            titulo: aviso.titulo,
            corpo: aviso.corpo,
            entidade: aviso.entidade,
            entidadeId: aviso.entidadeId,
            caminho: aviso.caminho,
            chaveIdempotencia: chave,
          },
          agora,
        ),
      );
      if (resultado.repetida) repetidos += 1;
      else criados.push({ id: resultado.id });
    } catch (erro) {
      if (foiOutraRodadaQueGravou(db, erro, chave, destinatarioUserId, aviso.organizationId)) {
        // O aviso existe, e existe uma vez só: é repetição, não falha. Fica no
        // log porque dois agendadores disparando juntos é coisa que a operação
        // precisa ver, e contador subindo não conta isso a quem observa ao vivo.
        repetidos += 1;
        log.info('automacao.aviso.corrida', {
          automacao: aviso.automacao,
          entidadeId: aviso.entidadeId,
          janela: aviso.janela,
          motivo: mensagemDoErro(erro),
        });
        continue;
      }
      falhas.push(mensagemDoErro(erro));
      log.warn('automacao.aviso.falhou', {
        automacao: aviso.automacao,
        entidadeId: aviso.entidadeId,
        janela: aviso.janela,
        motivo: mensagemDoErro(erro),
      });
    }
  }
  return { criados, repetidos, semDestinatario: false, falhas };
}

/**
 * Roda uma automação: abre a linha da rodada, avalia, avisa e fecha.
 *
 * A linha abre **antes** da avaliação, com `concluida_em` nulo: rodada que
 * morre no meio deixa rastro de que foi tentada, pela mesma razão que o
 * histórico de envio da 107 grava a tentativa antes de chamar o fornecedor. A
 * abertura e o fechamento têm cada um o seu evento de trilha
 * (`automacao.rodada.iniciada` e `automacao.rodada`), cada um na transação da
 * escrita que ele descreve.
 */
async function rodarUma(
  db: Banco,
  automacao: ChaveAutomacao,
  dia: string,
  agora: Date,
  despachar: boolean,
): Promise<ResumoAutomacao> {
  const rodadaId = novoId('aut');
  db.transacao(() => {
    db.run(
      `INSERT INTO automacao_rodadas (id, automacao, dia, iniciada_em)
       VALUES (?, ?, ?, ?)`,
      [rodadaId, automacao, dia, agora.toISOString()],
    );
    // Na mesma transação do INSERT, e não só no fechamento: rodada que morre no
    // meio (processo derrubado, erro fora do `try`) deixaria linha aberta sem
    // nenhum evento a descrevê-la, e "esta rodada foi disparada, quando e de
    // onde?" ficaria sem resposta na trilha. Quem executa é o agendador, logo
    // ator e origem são de sistema — a rodada não tem sessão.
    registrarEvento(
      db,
      {
        ator: ATOR_SISTEMA,
        origem: ORIGEM_SISTEMA,
        organizationId: null,
        acao: 'automacao.rodada.iniciada',
        entidade: 'automacao_rodada',
        entidadeId: rodadaId,
        detalhe: { automacao, dia },
      },
      agora,
    );
  });

  const resumo: ResumoAutomacao = {
    automacao,
    rodadaId,
    avaliados: 0,
    notificados: 0,
    repetidos: 0,
    semDestinatario: 0,
    falhas: 0,
    erro: null,
  };
  const porDespachar: { id: string; organizationId: string | null }[] = [];

  try {
    const devidos = REGRAS[automacao](db, dia, agora);
    resumo.avaliados = devidos.length;

    for (const aviso of devidos) {
      const feito = criarAvisos(db, aviso, agora);
      resumo.notificados += feito.criados.length;
      resumo.repetidos += feito.repetidos;
      if (feito.semDestinatario) resumo.semDestinatario += 1;
      if (feito.falhas.length > 0) {
        resumo.falhas += feito.falhas.length;
        resumo.erro ??= feito.falhas[0] ?? null;
      }
      for (const criado of feito.criados) {
        porDespachar.push({ id: criado.id, organizationId: aviso.organizationId });
      }
    }
  } catch (erro) {
    resumo.falhas += 1;
    resumo.erro ??= mensagemDoErro(erro);
    log.warn('automacao.rodada.falhou', { automacao, motivo: mensagemDoErro(erro) });
  }

  // O despacho vem depois das escritas, e fora de transação: ele chama
  // fornecedor externo, e transação aberta esperando rede é transação que
  // tranca o banco. `despacharNotificacao` nunca lança — o resultado por canal
  // vai para o histórico de envio da 107.
  if (despachar) {
    for (const alvo of porDespachar) {
      await despacharNotificacao(db, alvo, agora);
    }
  }

  const fim = new Date();
  db.transacao(() => {
    db.run(
      `UPDATE automacao_rodadas
          SET concluida_em = ?, avaliados = ?, notificados = ?, repetidos = ?,
              sem_destinatario = ?, falhas = ?, erro = ?
        WHERE id = ?`,
      [
        fim.toISOString(),
        resumo.avaliados,
        resumo.notificados,
        resumo.repetidos,
        resumo.semDestinatario,
        resumo.falhas,
        resumo.erro,
        rodadaId,
      ],
    );
    // Na mesma transação do fechamento: a trilha descreve esta escrita, e
    // gravá-la fora deixaria rodada fechada sem evento, ou evento sem rodada.
    registrarEvento(
      db,
      {
        ator: ATOR_SISTEMA,
        origem: ORIGEM_SISTEMA,
        organizationId: null,
        acao: 'automacao.rodada',
        entidade: 'automacao_rodada',
        entidadeId: rodadaId,
        detalhe: {
          automacao,
          dia,
          avaliados: resumo.avaliados,
          notificados: resumo.notificados,
          repetidos: resumo.repetidos,
          semDestinatario: resumo.semDestinatario,
          falhas: resumo.falhas,
        },
      },
      fim,
    );
  });

  if (resumo.notificados > 0 || resumo.falhas > 0) {
    log.info('automacao.rodada', {
      automacao,
      dia,
      avaliados: resumo.avaliados,
      notificados: resumo.notificados,
      repetidos: resumo.repetidos,
      falhas: resumo.falhas,
    });
  }
  return resumo;
}

/**
 * A rodada completa: cada automação do catálogo, uma vez, na ordem dele.
 *
 * Rotina de sistema: sem usuário, sem permissão, sem id vindo de requisição.
 * Ator `SISTEMA` na trilha.
 */
export async function rodadaDeAutomacoes(
  db: Banco,
  opcoes: OpcoesDaRodada = {},
): Promise<ResumoDasAutomacoes> {
  const agora = opcoes.agora ?? new Date();
  const dia = dataDoDia(agora);
  const despachar = opcoes.despachar ?? true;
  const quais = opcoes.somente ?? AUTOMACOES;

  const porAutomacao: ResumoAutomacao[] = [];
  for (const automacao of AUTOMACOES) {
    if (!quais.includes(automacao)) continue;
    porAutomacao.push(await rodarUma(db, automacao, dia, agora, despachar));
  }
  return { dia, porAutomacao };
}

/**
 * A última rodada de cada automação, para quem precisa saber se o relógio está
 * batendo. Leitura de contador de sistema, sem dado de cliente: não há recorte
 * por empresa a aplicar porque não há empresa na tabela (ver migração 108).
 */
export function ultimasRodadas(db: Banco): {
  automacao: ChaveAutomacao;
  dia: string;
  iniciadaEm: string;
  concluidaEm: string | null;
  notificados: number;
  falhas: number;
}[] {
  const linhas = db.query<{
    automacao: string;
    dia: string;
    iniciada_em: string;
    concluida_em: string | null;
    notificados: number;
    falhas: number;
  }>(
    `SELECT r.automacao, r.dia, r.iniciada_em, r.concluida_em, r.notificados, r.falhas
       FROM automacao_rodadas r
      WHERE r.iniciada_em = (
              SELECT MAX(r2.iniciada_em) FROM automacao_rodadas r2
               WHERE r2.automacao = r.automacao
            )
      ORDER BY r.automacao`,
  );
  return linhas.map((linha) => ({
    automacao: String(linha.automacao) as ChaveAutomacao,
    dia: String(linha.dia),
    iniciadaEm: String(linha.iniciada_em),
    concluidaEm: linha.concluida_em === null ? null : String(linha.concluida_em),
    notificados: Number(linha.notificados),
    falhas: Number(linha.falhas),
  }));
}
