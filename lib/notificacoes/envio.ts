/**
 * Despacho da notificação pelos canais externos, com histórico (seção 6.10;
 * tarefa 7.7).
 *
 * ---------------------------------------------------------------------------
 * Fora da transação, de propósito
 * ---------------------------------------------------------------------------
 * `notificar` cria a linha interna dentro da transação do fato que a justifica.
 * O despacho roda **depois**, porque chamada de rede dentro de transação é
 * transação aberta na mão de um fornecedor: um fornecedor lento viraria lock de
 * banco, e um fornecedor fora do ar viraria rollback de uma fatura que venceu
 * de verdade. O aviso interno nunca depende de o e-mail sair.
 *
 * ---------------------------------------------------------------------------
 * Nada aqui lança
 * ---------------------------------------------------------------------------
 * Toda falha vira uma linha `FALHOU` com motivo e uma linha de log. Quem chama
 * é o módulo de negócio no fim de uma escrita que já aconteceu, ou a rodada das
 * automações: nos dois casos, erro de envio não pode derrubar a operação.
 *
 * ---------------------------------------------------------------------------
 * A reserva vem antes do envio
 * ---------------------------------------------------------------------------
 * A linha de `notificacao_envios` nasce `ENFILEIRADO` **antes** da chamada ao
 * fornecedor, com chave de idempotência determinística (notificação + canal).
 * Duas consequências, as duas desejadas: envio que morre no meio (processo
 * encerrado, máquina reiniciada) deixa rastro de que foi tentado, em vez de
 * desaparecer; e a segunda tentativa de despachar a mesma notificação pelo
 * mesmo canal bate no UNIQUE do banco e não manda o aviso duas vezes.
 *
 * Diferente dos alertas de cobrança da 023, a reserva **não** é desfeita na
 * falha: aqui a linha guarda o motivo, que é o que a tela de histórico mostra.
 * Reenvio é decisão de quem opera, não repetição automática.
 */
import { log } from '../log.ts';
import { config } from '../config/ambiente.ts';
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { enviarEmail, remetente } from '../integracoes/email/index.ts';
import {
  MODELOS_WHATSAPP,
  enviarWhatsApp,
  whatsappAtivo,
} from '../integracoes/whatsapp/index.ts';
import {
  CANAIS_EXTERNOS,
  etiquetaDoTipo,
  eTipoConhecido,
  type CanalExterno,
  type TipoNotificacao,
} from './catalogo.ts';
import { canalLigado } from './preferencias.ts';

/** Por que um canal não foi usado, ou o que aconteceu nele. */
export type ResultadoCanal =
  /** Enviado pelo fornecedor (ou pelo adaptador de desenvolvimento). */
  | 'enviado'
  /** A pessoa desligou este canal para este tipo. */
  | 'opt_out'
  /** O canal não está configurado no ambiente (WhatsApp sem fornecedor). */
  | 'canal_indisponivel'
  /** A pessoa não tem endereço ou telefone para este canal. */
  | 'sem_destino'
  /** Já havia tentativa registrada para esta notificação neste canal. */
  | 'repetido'
  /** O fornecedor recusou. O motivo fica na linha do histórico. */
  | 'falhou';

export type Despacho = {
  notificacaoId: string;
  porCanal: Record<CanalExterno, ResultadoCanal>;
};

/**
 * O que despachar, e de quem.
 *
 * A empresa vem **explícita**, como em `alertarFalhaDeCobranca`: o despacho
 * roda fora de requisição (não há sessão de onde tirá-la) e mexe em duas
 * tabelas multi-tenant. Quem chama acabou de criar a notificação e tem o par
 * na mão; exigi-lo é o que permite a toda consulta e a toda escrita deste
 * módulo levarem o recorte por empresa. Nulo = aviso interno da Flex, e aí o
 * recorte é `organization_id IS NULL`, que é igualmente explícito.
 */
export type AlvoDoDespacho = {
  id: string;
  organizationId: string | null;
};

type LinhaNotificacao = {
  id: string;
  organization_id: string | null;
  destinatario_user_id: string;
  tipo: string;
  titulo: string;
  corpo: string;
  caminho: string | null;
};

type Destinatario = {
  nome: string;
  email: string | null;
  telefone: string | null;
};

const LIMITE_RESUMO_WHATSAPP = 200;

/** Uma linha só, sem quebra: parâmetro de modelo de WhatsApp não aceita. */
function resumoCurto(corpo: string): string {
  const linha = corpo.replace(/\s+/g, ' ').trim();
  return linha.length > LIMITE_RESUMO_WHATSAPP
    ? `${linha.slice(0, LIMITE_RESUMO_WHATSAPP - 1)}…`
    : linha;
}

function enderecoCompleto(caminho: string | null): string | null {
  return caminho ? `${config.appUrl}${caminho}` : null;
}

function corpoDoEmail(notificacao: LinhaNotificacao, nome: string): string {
  const endereco = enderecoCompleto(notificacao.caminho);
  const partes = [
    `Olá, ${nome}.`,
    '',
    notificacao.corpo,
  ];
  if (endereco) {
    partes.push('', `Para ver na plataforma: ${endereco}`);
  }
  partes.push(
    '',
    'Este aviso foi enviado pela Plataforma de Gestão da Flex Auction.',
    'Você escolhe quais avisos recebe por e-mail na tela de notificações.',
  );
  return partes.join('\n');
}

/**
 * Reserva a tentativa. Devolve o id, ou `null` quando já havia uma.
 *
 * A colisão é reconhecida pela consulta prévia **e** pelo erro do UNIQUE: a
 * consulta resolve o caso comum, e o `catch` resolve a corrida entre duas
 * rodadas simultâneas, que é o caso que manda o aviso duas vezes.
 */
function reservar(
  db: Banco,
  notificacao: LinhaNotificacao,
  canal: CanalExterno,
  destino: string,
  etiqueta: string,
  agora: Date,
): string | null {
  const chave = `notificacao:${notificacao.id}:${canal}`;
  const instante = agora.toISOString();
  const id = novoId('nev');

  try {
    db.run(
      `INSERT INTO notificacao_envios (
         id, notificacao_id, organization_id, destinatario_user_id, canal,
         destino, etiqueta, status, chave_idempotencia, criado_em, atualizado_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ENFILEIRADO', ?, ?, ?)`,
      [
        id,
        notificacao.id,
        notificacao.organization_id,
        notificacao.destinatario_user_id,
        canal,
        destino,
        etiqueta,
        chave,
        instante,
        instante,
      ],
    );
    return id;
  } catch (erro) {
    const recorte = recorteDoEnvio(notificacao.organization_id);
    const existente = db.one<{ id: string }>(
      `SELECT id FROM notificacao_envios
        WHERE chave_idempotencia = ? AND notificacao_id = ? ${recorte.sql}`,
      [chave, notificacao.id, ...recorte.parametro],
    );
    if (existente) return null;
    // Não foi colisão: o problema é outro, e esconder não ajudaria ninguém.
    throw erro;
  }
}

/**
 * O recorte das escritas no histórico.
 *
 * `notificacao_envios` é tabela multi-tenant, e `WHERE id = ?` sozinho é
 * escrita sem filtro de organização — vale a mesma regra da leitura. O id vem
 * de uma reserva que este processo acabou de criar, então o filtro nunca muda
 * o resultado hoje; ele existe para o dia em que mudar.
 */
function recorteDoEnvio(organizationId: string | null): { sql: string; parametro: string[] } {
  return organizationId
    ? { sql: 'AND organization_id = ?', parametro: [organizationId] }
    : { sql: 'AND organization_id IS NULL', parametro: [] };
}

function confirmar(
  db: Banco,
  envioId: string,
  organizationId: string | null,
  dados: { adaptador: string; envioFornecedor: string; repetido: boolean; enviadoEm: string },
  agora: Date,
): void {
  const recorte = recorteDoEnvio(organizationId);
  db.run(
    `UPDATE notificacao_envios
        SET status = 'ENVIADO', adaptador = ?, envio_id = ?, repetido = ?,
            enviado_em = ?, atualizado_em = ?
      WHERE id = ? ${recorte.sql}`,
    [
      dados.adaptador,
      dados.envioFornecedor,
      dados.repetido ? 1 : 0,
      dados.enviadoEm,
      agora.toISOString(),
      envioId,
      ...recorte.parametro,
    ],
  );
}

const LIMITE_MOTIVO = 500;

function marcarFalha(
  db: Banco,
  envioId: string,
  organizationId: string | null,
  motivo: string,
  agora: Date,
): void {
  const recorte = recorteDoEnvio(organizationId);
  db.run(
    `UPDATE notificacao_envios
        SET status = 'FALHOU', motivo_falha = ?, atualizado_em = ?
      WHERE id = ? ${recorte.sql}`,
    [
      motivo.slice(0, LIMITE_MOTIVO) || 'falha sem motivo informado',
      agora.toISOString(),
      envioId,
      ...recorte.parametro,
    ],
  );
}

async function despacharCanal(
  db: Banco,
  notificacao: LinhaNotificacao,
  tipo: TipoNotificacao,
  destinatario: Destinatario,
  canal: CanalExterno,
  agora: Date,
): Promise<ResultadoCanal> {
  if (!canalLigado(db, notificacao.destinatario_user_id, tipo, canal)) return 'opt_out';
  if (canal === 'WHATSAPP' && !whatsappAtivo()) return 'canal_indisponivel';

  const destino = canal === 'EMAIL' ? destinatario.email : destinatario.telefone;
  if (!destino) return 'sem_destino';

  const etiqueta = etiquetaDoTipo(tipo);
  const envioId = reservar(db, notificacao, canal, destino, etiqueta, agora);
  if (!envioId) return 'repetido';

  try {
    const resultado =
      canal === 'EMAIL'
        ? await enviarEmail({
            para: { email: destino, nome: destinatario.nome },
            assunto: notificacao.titulo,
            texto: corpoDoEmail(notificacao, destinatario.nome),
            etiqueta,
            responderPara: remetente().email,
            chaveIdempotencia: `notificacao:${notificacao.id}:EMAIL`,
          })
        : await enviarWhatsApp({
            telefone: destino,
            modelo: MODELOS_WHATSAPP.notificacao,
            parametros: [notificacao.titulo, resumoCurto(notificacao.corpo)],
            etiqueta,
            chaveIdempotencia: `notificacao:${notificacao.id}:WHATSAPP`,
          });

    confirmar(
      db,
      envioId,
      notificacao.organization_id,
      {
        adaptador: resultado.adaptador,
        envioFornecedor: resultado.id,
        repetido: resultado.repetido,
        enviadoEm: resultado.enviadoEm,
      },
      agora,
    );
    return 'enviado';
  } catch (erro) {
    const motivo = erro instanceof Error ? erro.message : String(erro);
    marcarFalha(db, envioId, notificacao.organization_id, motivo, agora);
    log.warn('notificacao.envio.falhou', {
      notificacaoId: notificacao.id,
      canal,
      tipo,
      motivo,
    });
    return 'falhou';
  }
}

/**
 * Despacha uma notificação pelos canais externos ligados para o destinatário.
 *
 * Nunca lança: o retorno diz o que aconteceu em cada canal, e o histórico
 * guarda a evidência. Notificação inexistente devolve todos os canais como
 * `sem_destino` — sem destinatário, não há o que mandar.
 */
export async function despacharNotificacao(
  db: Banco,
  alvo: AlvoDoDespacho,
  agora = new Date(),
): Promise<Despacho> {
  const { id: notificacaoId, organizationId } = alvo;
  const vazio = (motivo: ResultadoCanal): Despacho => ({
    notificacaoId,
    porCanal: { EMAIL: motivo, WHATSAPP: motivo },
  });

  // A empresa entra no `WHERE`, e não só no id: id é opaco, mas o que impede
  // uma rotina de despachar o aviso da empresa errada é o recorte, não a
  // opacidade. Mesmo desenho de `alertarFalhaDeCobranca` na `lib/financeiro`.
  const notificacao = db.one<LinhaNotificacao>(
    `SELECT id, organization_id, destinatario_user_id, tipo, titulo, corpo, caminho
       FROM notificacoes
      WHERE id = ?
        AND ${organizationId ? 'organization_id = ?' : 'organization_id IS NULL'}`,
    organizationId ? [notificacaoId, organizationId] : [notificacaoId],
  );
  if (!notificacao) {
    log.warn('notificacao.envio.inexistente', { notificacaoId });
    return vazio('sem_destino');
  }
  if (!eTipoConhecido(notificacao.tipo)) {
    log.warn('notificacao.envio.tipo_desconhecido', {
      notificacaoId,
      tipo: notificacao.tipo,
    });
    return vazio('sem_destino');
  }
  const tipo = notificacao.tipo;

  // O dado de contato (nome, e-mail, telefone) é lido **depois** de a
  // notificação passar pelo recorte por empresa acima, e só do destinatário
  // dela: a checagem que autoriza esta leitura de dado pessoal é a do passo
  // anterior, não a existência do id.
  //
  // Pessoa desativada, bloqueada ou excluída não recebe aviso externo: o aviso
  // interno fica na caixa dela, mas mandar e-mail para quem perdeu o acesso é
  // vazamento pequeno e constante.
  const usuario = db.one<{
    nome: string;
    email: string;
    telefone: string | null;
    ativo: number;
    bloqueado_em: string | null;
    excluido_em: string | null;
  }>(
    `SELECT nome, email, telefone, ativo, bloqueado_em, excluido_em
       FROM users WHERE id = ?`,
    [notificacao.destinatario_user_id],
  );
  if (!usuario || usuario.ativo !== 1 || usuario.bloqueado_em || usuario.excluido_em) {
    return vazio('sem_destino');
  }

  const destinatario: Destinatario = {
    nome: usuario.nome,
    email: usuario.email,
    telefone: usuario.telefone,
  };

  const porCanal = { EMAIL: 'sem_destino', WHATSAPP: 'sem_destino' } as Record<
    CanalExterno,
    ResultadoCanal
  >;

  for (const canal of CANAIS_EXTERNOS) {
    try {
      porCanal[canal] = await despacharCanal(
        db,
        notificacao,
        tipo,
        destinatario,
        canal,
        agora,
      );
    } catch (erro) {
      // A promessa de "nada aqui lança" vale até para falha de banco na
      // reserva: um canal com problema não derruba o outro nem quem chamou.
      log.error('notificacao.envio.erro_interno', {
        notificacaoId,
        canal,
        erro: erro instanceof Error ? erro.message : String(erro),
      });
      porCanal[canal] = 'falhou';
    }
  }

  return { notificacaoId: notificacao.id, porCanal };
}
