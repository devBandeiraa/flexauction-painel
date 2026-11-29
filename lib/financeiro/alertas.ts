/**
 * Os avisos de cobrança (tarefa 5.8; seção 5.5: "enviar alertas antes/depois do
 * vencimento e sobre falhas").
 *
 * ---------------------------------------------------------------------------
 * O que este módulo faz, e o que ele se recusa a fazer
 * ---------------------------------------------------------------------------
 * Duas entradas, e as duas passam pela porta de e-mail (seção 9):
 *
 *   - `enviarAlertasDeCobranca` é **rotina**: varre as faturas em aberto de
 *     todas as empresas, compara o vencimento com a data de hoje e manda o
 *     aviso de cada marco devido;
 *   - `alertarFalhaDeCobranca` é **evento**: a tentativa falhou, e o cliente
 *     tem de saber que nada foi debitado e que o cartão precisa de atenção.
 *
 * Quatro recusas que não são detalhe de implementação:
 *
 *   1. **nenhum prazo é escolhido aqui.** Quantos dias antes e depois do
 *      vencimento a Flex avisa é decisão comercial (seção 15), e as duas listas
 *      nascem vazias em `config`. Lista vazia significa "ninguém definiu": a
 *      rotina não manda aviso de calendário nenhum, e não finge um padrão. O
 *      aviso de **falha** não depende de prazo e sai sempre;
 *   2. **o mesmo marco não é avisado duas vezes.** A trava é o índice único de
 *      `cobranca_alertas (invoice_id, tipo, marco)`, não um `if` — rotina que
 *      roda de hora em hora, duas instâncias ao mesmo tempo, ou um retry de
 *      fila esbarram no banco, e o cliente recebe um e-mail só;
 *   3. **o envio acontece fora da transação.** Chamada de rede dentro de
 *      transação de SQLite prende o banco pelo tempo do terceiro — a mesma
 *      razão de `cartoes.ts` e `pagamento-fatura.ts`. A ordem aqui é: reservar
 *      o marco numa transação curta (linha + trilha), **depois** enviar, e
 *      apagar a reserva se o envio falhar. Reservar antes é o que impede dois
 *      processos de mandarem o mesmo aviso; apagar no erro é o que permite a
 *      próxima rodada tentar de novo;
 *   4. **empresa sem endereço de cobrança não recebe aviso inventado.** O
 *      destinatário é o contato financeiro, o administrativo ou o representante
 *      legal, nessa ordem — e, não havendo nenhum com e-mail plausível, a
 *      rotina registra o caso no log e segue. Mandar para um endereço
 *      adivinhado é pior do que não mandar.
 *
 * As funções deste módulo não têm guarda de permissão, e por isso **não**
 * aceitam id vindo de requisição: são rotina de sistema (ator `SISTEMA`, como
 * `cadastro/situacao-cnpj.ts`), a rodada varre o que o próprio SQL seleciona, e
 * `alertarFalhaDeCobranca` recebe os ids de quem **acabou de** gravar a
 * tentativa, já resolvidos no servidor. Ninguém pediu este e-mail: ele é
 * consequência do calendário ou da recusa do gateway.
 */
import { ATOR_SISTEMA, ORIGEM_SISTEMA, registrarEvento } from '../auditoria.ts';
import { config } from '../config/ambiente.ts';
import type { Banco } from '../db/driver.ts';
import { STATUS_FATURA_PAGAVEIS } from '../dominio/financeiro.ts';
import { dataDoDia } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import {
  eEnderecoPlausivel,
  enviarEmail,
  remetente,
  type Destinatario,
} from '../integracoes/email/index.ts';
import { log } from '../log.ts';
import {
  ADAPTADOR_RESERVA,
  etiquetaDoAlerta,
  MARCO_NO_VENCIMENTO,
  marcoAntes,
  marcoDaFalha,
  marcoDepois,
  type AlertaDevido,
  type TipoAlertaCobranca,
} from './alertas-tipos.ts';
import { textoDoAviso, type FaturaDoAviso } from './mensagens-alerta.ts';

/**
 * Teto de faturas por rodada. Existe para a rotina ter fim conhecido: base com
 * dez mil faturas vencidas não deve virar dez mil e-mails numa execução.
 */
export const LIMITE_FATURAS_POR_RODADA = 500;


/**
 * Depois de quanto tempo uma reserva é tratada como abandonada.
 *
 * Quinze minutos é muito mais do que qualquer envio de e-mail demora e
 * muito menos do que o intervalo entre rodadas: reserva mais velha que isso
 * é de um processo que morreu, não de um envio em curso.
 */
export const MINUTOS_PARA_RESERVA_VENCER = 15;

/** A ordem de preferência do destinatário. Ver recusa 4. */
export const CONTATOS_DE_COBRANCA = ['FINANCEIRO', 'ADMINISTRATIVO', 'REPRESENTANTE_LEGAL'];

type LinhaFaturaAberta = {
  id: string;
  organization_id: string;
  numero: string;
  competencia: string;
  vencimento_em: string;
  valor_total_centavos: number;
  valor_pago_centavos: number;
};

type LinhaContato = { tipo: string; nome: string; email: string | null };

export type ResultadoDeAviso =
  | 'enviado'
  | 'repetido'
  | 'sem_destinatario'
  | 'falha';

export type ResumoDaRodada = {
  /** Avisos efetivamente enviados nesta rodada. */
  enviados: number;
  /** Marcos devidos que já constavam como enviados. */
  repetidos: number;
  /** Faturas sem endereço de cobrança plausível. */
  semDestinatario: number;
  /** Envios que a porta recusou; a reserva foi desfeita e a próxima rodada tenta. */
  falhas: number;
};

const DATA_CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Distância em dias entre duas datas civis (`AAAA-MM-DD`), positiva quando a
 * segunda é depois da primeira.
 *
 * Conta em UTC a partir das partes da data, nunca de `new Date(texto)` local:
 * data civil não tem fuso, e somar horas a ela erra o dia por um em metade do
 * planeta — o mesmo cuidado que `dataBR` documenta.
 */
export function diasEntreDatasCivis(de: string, para: string): number | null {
  const a = DATA_CIVIL.exec(de);
  const b = DATA_CIVIL.exec(para);
  if (!a || !b) return null;
  const ms = (p: RegExpExecArray) => Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3]));
  const bruto = (ms(b) - ms(a)) / 86_400_000;
  return Number.isInteger(bruto) ? bruto : null;
}

/**
 * Os avisos de calendário devidos a uma fatura, dada a data de hoje.
 *
 * Função pura, e é ela que o teste cobra faixa por faixa. Devolve lista vazia
 * quando não há prazo configurado — é o caso de hoje, e é o caso certo.
 */
export function alertasDevidosDaFatura(
  fatura: { id: string; organizationId: string; vencimentoEm: string },
  hoje: string,
  prazos: { diasAntes: number[]; diasDepois: number[]; noVencimento: boolean },
): AlertaDevido[] {
  const distancia = diasEntreDatasCivis(hoje, fatura.vencimentoEm);
  if (distancia === null) return [];

  const base = { invoiceId: fatura.id, organizationId: fatura.organizationId };
  const devidos: AlertaDevido[] = [];

  if (distancia > 0) {
    // Um marco por rodada, e o **mais específico** dos alcançados: a três dias
    // do vencimento, com prazos `5,1`, o aviso é o de cinco dias; a um dia, é o
    // de um dia. Rotina que ficou parada de cinco a um dia manda só o de um —
    // "vence amanhã" é o que o cliente precisa saber, e despejar os dois avisos
    // juntos na caixa dele seria barulho. Os prazos vêm ordenados do maior para
    // o menor em `config`, então o último que satisfaz é o menor.
    const alcancados = prazos.diasAntes.filter((dias) => distancia <= dias);
    const alcancado = alcancados[alcancados.length - 1];
    if (alcancado !== undefined) {
      devidos.push({
        ...base,
        tipo: 'ANTES_VENCIMENTO',
        marco: marcoAntes(alcancado),
        dias: distancia,
      });
    }
    return devidos;
  }

  if (distancia === 0) {
    if (prazos.noVencimento) {
      devidos.push({ ...base, tipo: 'NO_VENCIMENTO', marco: MARCO_NO_VENCIMENTO, dias: 0 });
    }
    return devidos;
  }

  const atraso = -distancia;
  const alcancado = prazos.diasDepois.find((dias) => atraso >= dias);
  if (alcancado !== undefined) {
    devidos.push({
      ...base,
      tipo: 'APOS_VENCIMENTO',
      marco: marcoDepois(alcancado),
      dias: atraso,
    });
  }
  return devidos;
}

function prazosConfigurados() {
  return {
    diasAntes: config.cobrancaAlertaDiasAntes,
    diasDepois: config.cobrancaAlertaDiasDepois,
    noVencimento: config.cobrancaAlertaNoVencimento,
  };
}

/**
 * O endereço de cobrança da empresa: contato financeiro, administrativo ou
 * representante legal, na ordem de `CONTATOS_DE_COBRANCA`. Um só — aviso de
 * cobrança não é circular.
 */
export function destinatarioDeCobranca(db: Banco, organizationId: string): Destinatario | null {
  const contatos = db.query<LinhaContato>(
    `SELECT tipo, nome, email
       FROM organization_contatos
      WHERE organization_id = ? AND excluido_em IS NULL AND email IS NOT NULL`,
    [organizationId],
  );
  for (const tipo of CONTATOS_DE_COBRANCA) {
    const achado = contatos.find(
      (c) => c.tipo === tipo && c.email !== null && eEnderecoPlausivel(c.email.trim()),
    );
    if (achado?.email) return { email: achado.email.trim(), nome: achado.nome };
  }
  return null;
}

type DadosDoAlerta = {
  organizationId: string;
  invoiceId: string;
  tipo: TipoAlertaCobranca;
  marco: string;
  destinatario: string;
  assunto: string;
};

/**
 * Apaga a reserva que ficou para trás.
 *
 * Reserva só vira aviso quando a confirmação troca a linha. Se o processo
 * morrer entre uma coisa e outra — deploy no meio da rodada, timeout da função,
 * SIGKILL —, a linha fica eternamente reservada: o marco nunca mais pode ser
 * avisado, e no aviso de falha isso é definitivo, porque o marco é o id de uma
 * tentativa que não volta. Passados `MINUTOS_PARA_RESERVA_VENCER`, a reserva é
 * de um processo morto, e apagá-la devolve o marco à próxima rodada.
 *
 * O aviso **confirmado** nunca é tocado aqui: a condição exige o sentinela.
 */
function liberarReservaAbandonada(db: Banco, dados: DadosDoAlerta, agora: Date): void {
  const limite = new Date(agora.getTime() - MINUTOS_PARA_RESERVA_VENCER * 60_000).toISOString();
  const abandonadas = db.query<{ id: string }>(
    `SELECT id FROM cobranca_alertas
      WHERE organization_id = ? AND invoice_id = ? AND tipo = ? AND marco = ?
        AND adaptador = ? AND criado_em < ?`,
    [dados.organizationId, dados.invoiceId, dados.tipo, dados.marco, ADAPTADOR_RESERVA, limite],
  );
  for (const { id } of abandonadas) {
    db.transacao(() => {
      db.run(
        'DELETE FROM cobranca_alertas WHERE id = ? AND organization_id = ? AND adaptador = ?',
        [id, dados.organizationId, ADAPTADOR_RESERVA],
      );
      registrarEvento(
        db,
        {
          ator: ATOR_SISTEMA,
          origem: ORIGEM_SISTEMA,
          organizationId: dados.organizationId,
          acao: 'cobranca.alerta.reserva_abandonada',
          entidade: 'cobranca_alertas',
          entidadeId: id,
          detalhe: {
            invoiceId: dados.invoiceId,
            tipo: dados.tipo,
            marco: dados.marco,
            motivo: 'reserva sem confirmação de envio: o processo que a criou não terminou',
          },
        },
        agora,
      );
    });
    log.warn('cobranca.alerta.reserva_abandonada', {
      organizationId: dados.organizationId,
      invoiceId: dados.invoiceId,
      marco: dados.marco,
    });
  }
}

/**
 * Reserva o marco numa transação curta, junto da trilha (seção 8: escrita e
 * auditoria são atômicas). Devolve o id da linha, ou `null` quando o marco já
 * estava reservado — que é como a trava de reenvio se manifesta aqui.
 */
function reservarMarco(db: Banco, dados: DadosDoAlerta, agora: Date): string | null {
  const iso = agora.toISOString();
  liberarReservaAbandonada(db, dados, agora);
  const id = novoId('cba');
  try {
    db.transacao(() => {
      db.run(
        `INSERT INTO cobranca_alertas (
           id, organization_id, invoice_id, tipo, marco, destinatarios, assunto,
           etiqueta, adaptador, envio_id, repetido, enviado_em, criado_em
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          id,
          dados.organizationId,
          dados.invoiceId,
          dados.tipo,
          dados.marco,
          dados.destinatario,
          dados.assunto,
          etiquetaDoAlerta(dados.tipo),
          // Preenchidos na reserva com o que já se sabe: as duas colunas são
          // NOT NULL, e a linha é imutável (gatilho de `023`), então o envio
          // real não as reescreve — ele troca a linha inteira.
          ADAPTADOR_RESERVA,
          `reserva:${id}`,
          iso,
          iso,
        ],
      );
      registrarEvento(
        db,
        {
          ator: ATOR_SISTEMA,
          origem: ORIGEM_SISTEMA,
          organizationId: dados.organizationId,
          acao: 'cobranca.alerta.reservado',
          entidade: 'cobranca_alertas',
          entidadeId: id,
          detalhe: {
            invoiceId: dados.invoiceId,
            tipo: dados.tipo,
            marco: dados.marco,
            // O endereço vai para a trilha porque "para quem foi?" é a primeira
            // pergunta de toda reclamação de cobrança.
            destinatario: dados.destinatario,
          },
        },
        agora,
      );
    });
    return id;
  } catch (erro) {
    // Marco já reservado: o índice único recusou. Não é falha — é a trava
    // funcionando, e tratar como erro encheria o log de alarme falso.
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    // Só o índice único. `CHECK` e `FOREIGN KEY` também dizem "constraint",
    // e engoli-los como repetição esconderia insert recusado por defeito.
    if (/UNIQUE constraint failed/i.test(mensagem)) return null;
    throw erro;
  }
}

/** Desfaz a reserva de um marco cujo envio a porta recusou. */
function desfazerReserva(db: Banco, id: string, organizationId: string, agora: Date): void {
  db.transacao(() => {
    db.run('DELETE FROM cobranca_alertas WHERE id = ? AND organization_id = ?', [
      id,
      organizationId,
    ]);
    registrarEvento(
      db,
      {
        ator: ATOR_SISTEMA,
        origem: ORIGEM_SISTEMA,
        organizationId,
        acao: 'cobranca.alerta.envio_falhou',
        entidade: 'cobranca_alertas',
        entidadeId: id,
        detalhe: { reservaDesfeita: true },
      },
      agora,
    );
  });
}

/**
 * Confirma o envio: a linha reservada dá lugar à definitiva, com o id do
 * fornecedor. Troca, e não UPDATE, porque a linha é imutável por gatilho — e a
 * imutabilidade vale a pena: aviso que saiu do servidor não se reescreve.
 */
function confirmarEnvio(
  db: Banco,
  reserva: string,
  dados: DadosDoAlerta & {
    adaptador: string;
    envioId: string;
    repetido: boolean;
    enviadoEm: string;
  },
  agora: Date,
): void {
  const iso = agora.toISOString();
  db.transacao(() => {
    db.run('DELETE FROM cobranca_alertas WHERE id = ? AND organization_id = ?', [
      reserva,
      dados.organizationId,
    ]);
    db.run(
      `INSERT INTO cobranca_alertas (
         id, organization_id, invoice_id, tipo, marco, destinatarios, assunto,
         etiqueta, adaptador, envio_id, repetido, enviado_em, criado_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reserva,
        dados.organizationId,
        dados.invoiceId,
        dados.tipo,
        dados.marco,
        dados.destinatario,
        dados.assunto,
        etiquetaDoAlerta(dados.tipo),
        dados.adaptador,
        dados.envioId,
        dados.repetido ? 1 : 0,
        dados.enviadoEm,
        iso,
      ],
    );
    registrarEvento(
      db,
      {
        ator: ATOR_SISTEMA,
        origem: ORIGEM_SISTEMA,
        organizationId: dados.organizationId,
        acao: 'cobranca.alerta.enviado',
        entidade: 'cobranca_alertas',
        entidadeId: reserva,
        detalhe: {
          invoiceId: dados.invoiceId,
          tipo: dados.tipo,
          marco: dados.marco,
          destinatario: dados.destinatario,
          adaptador: dados.adaptador,
          repetido: dados.repetido,
        },
      },
      agora,
    );
  });
}

type FaturaParaAviso = FaturaDoAviso & { id: string; organizationId: string };

/**
 * Reserva, envia e confirma um aviso. Devolve o que aconteceu e **nunca
 * lança**: uma fatura com problema não interrompe a rodada das outras.
 */
async function tentarAviso(
  db: Banco,
  fatura: FaturaParaAviso,
  devido: AlertaDevido,
  agora: Date,
): Promise<ResultadoDeAviso> {
  const destinatario = destinatarioDeCobranca(db, fatura.organizationId);
  if (!destinatario) {
    log.warn('cobranca.alerta.sem_destinatario', {
      organizationId: fatura.organizationId,
      invoiceId: fatura.id,
      tipo: devido.tipo,
    });
    return 'sem_destinatario';
  }

  const { assunto, texto } = textoDoAviso(devido.tipo, fatura, devido.dias ?? 0);
  const dados: DadosDoAlerta = {
    organizationId: fatura.organizationId,
    invoiceId: fatura.id,
    tipo: devido.tipo,
    marco: devido.marco,
    destinatario: destinatario.email,
    assunto,
  };
  const reserva = reservarMarco(db, dados, agora);
  if (!reserva) return 'repetido';

  try {
    const resultado = await enviarEmail({
      para: destinatario,
      assunto,
      texto,
      etiqueta: etiquetaDoAlerta(devido.tipo),
      responderPara: remetente().email,
      // Determinística: fatura, tipo e marco. Reenvio da mesma rodada, ou de
      // uma fila reprocessada, conta como um envio no fornecedor.
      chaveIdempotencia: `alerta:${fatura.id}:${devido.tipo}:${devido.marco}`,
    });
    confirmarEnvio(
      db,
      reserva,
      {
        ...dados,
        adaptador: resultado.adaptador,
        envioId: resultado.id,
        repetido: resultado.repetido,
        enviadoEm: resultado.enviadoEm,
      },
      agora,
    );
    return 'enviado';
  } catch (erro) {
    // A reserva sai, e a próxima rodada tenta de novo. Deixá-la no banco
    // marcaria como avisado um cliente que não recebeu nada.
    desfazerReserva(db, reserva, fatura.organizationId, agora);
    log.error('cobranca.alerta.envio_recusado', {
      organizationId: fatura.organizationId,
      invoiceId: fatura.id,
      tipo: devido.tipo,
      marco: devido.marco,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return 'falha';
  }
}

/**
 * `tentarAviso` com a promessa cumprida: nada daqui lança.
 *
 * A leitura do contato e a reserva ficam fora do `try` interno, e banco
 * ocupado (`SQLITE_BUSY`) subiria até a rota do webhook, que conta com esta
 * função para não transformar evento já aplicado em erro 500 — o gateway
 * reenviaria um evento que surtiu efeito. Falha aqui é uma linha de log e um
 * aviso a menos, nunca um pagamento perdido (achado da revisão).
 */
async function mandarAviso(
  db: Banco,
  fatura: FaturaParaAviso,
  devido: AlertaDevido,
  agora: Date,
): Promise<ResultadoDeAviso> {
  try {
    return await tentarAviso(db, fatura, devido, agora);
  } catch (erro) {
    log.error('cobranca.alerta.falhou', {
      organizationId: fatura.organizationId,
      invoiceId: fatura.id,
      tipo: devido.tipo,
      marco: devido.marco,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return 'falha';
  }
}

function faturasEmAberto(db: Banco, limite: number): LinhaFaturaAberta[] {
  const marcas = STATUS_FATURA_PAGAVEIS.map(() => '?').join(', ');
  return db.query<LinhaFaturaAberta>(
    `SELECT id, organization_id, numero, competencia, vencimento_em,
            valor_total_centavos, valor_pago_centavos
       FROM invoices
      WHERE status IN (${marcas})
        AND valor_total_centavos > valor_pago_centavos
      ORDER BY vencimento_em ASC, id ASC
      LIMIT ?`,
    [...STATUS_FATURA_PAGAVEIS, limite],
  );
}

function paraAviso(linha: LinhaFaturaAberta): FaturaParaAviso {
  return {
    id: linha.id,
    organizationId: linha.organization_id,
    numero: linha.numero,
    competencia: linha.competencia,
    vencimentoEm: linha.vencimento_em,
    // O saldo, não o total (regra 3 de `mensagens-alerta.ts`).
    saldoCentavos: linha.valor_total_centavos - linha.valor_pago_centavos,
  };
}

/**
 * A rodada de avisos de calendário. Rotina de sistema: sem usuário, sem
 * permissão, sem id vindo de fora.
 */
export async function enviarAlertasDeCobranca(
  db: Banco,
  opcoes: { agora?: Date; limite?: number } = {},
): Promise<ResumoDaRodada> {
  const agora = opcoes.agora ?? new Date();
  const hoje = dataDoDia(agora);
  const prazos = prazosConfigurados();
  const resumo: ResumoDaRodada = { enviados: 0, repetidos: 0, semDestinatario: 0, falhas: 0 };

  // Sem prazo configurado não há aviso de calendário, e nem consulta: a rotina
  // não deve nem varrer o banco para descobrir que não tem nada a fazer.
  if (!prazos.noVencimento && prazos.diasAntes.length === 0 && prazos.diasDepois.length === 0) {
    log.info('cobranca.alerta.sem_prazo_configurado', {});
    return resumo;
  }

  for (const linha of faturasEmAberto(db, opcoes.limite ?? LIMITE_FATURAS_POR_RODADA)) {
    const fatura = paraAviso(linha);
    for (const devido of alertasDevidosDaFatura(fatura, hoje, prazos)) {
      const resultado = await mandarAviso(db, fatura, devido, agora);
      if (resultado === 'enviado') resumo.enviados += 1;
      else if (resultado === 'repetido') resumo.repetidos += 1;
      else if (resultado === 'sem_destinatario') resumo.semDestinatario += 1;
      else resumo.falhas += 1;
    }
  }
  return resumo;
}

/**
 * Avisa que a cobrança falhou. Chamada por quem **acabou de** gravar a
 * tentativa, com os ids já resolvidos no servidor, e **fora** da transação do
 * dinheiro: o e-mail não é parte do pagamento, e prender a transação pela rede
 * do fornecedor de e-mail atrasaria a confirmação da cobrança.
 *
 * Nunca lança: falha de aviso não desfaz o registro da tentativa.
 */
export async function alertarFalhaDeCobranca(
  db: Banco,
  entrada: { organizationId: string; invoiceId: string; tentativaId: string; agora?: Date },
): Promise<ResultadoDeAviso | 'fatura_inexistente'> {
  const agora = entrada.agora ?? new Date();
  const [linha] = db.query<LinhaFaturaAberta>(
    `SELECT id, organization_id, numero, competencia, vencimento_em,
            valor_total_centavos, valor_pago_centavos
       FROM invoices
      WHERE id = ? AND organization_id = ?
      LIMIT 1`,
    [entrada.invoiceId, entrada.organizationId],
  );
  if (!linha) {
    log.error('cobranca.alerta.fatura_inexistente', {
      organizationId: entrada.organizationId,
      invoiceId: entrada.invoiceId,
    });
    return 'fatura_inexistente';
  }
  // O marco é a tentativa: duas falhas da mesma fatura são dois avisos, porque
  // são dois acontecimentos — e a mesma tentativa reprocessada é um só.
  return mandarAviso(
    db,
    paraAviso(linha),
    {
      invoiceId: linha.id,
      organizationId: linha.organization_id,
      tipo: 'FALHA_COBRANCA',
      marco: marcoDaFalha(entrada.tentativaId),
    },
    agora,
  );
}
