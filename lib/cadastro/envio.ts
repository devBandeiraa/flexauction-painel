/**
 * Envio e acompanhamento do cadastro (seção 4.6, tarefa 2.14).
 *
 * É o último passo do cadastro público: revisar, enviar, receber um protocolo e
 * acompanhar o status. O que este módulo entrega:
 *
 *  * `resumoDoCadastro`, que monta a revisão de tudo o que será enviado;
 *  * `pendenciasDoEnvio`, que diz o que falta, em texto escrito para quem
 *     preenche, e com o endereço do passo que resolve cada pendência;
 *  * `enviarCadastro`, que gera o protocolo, muda o status, grava a trilha e
 *     avisa a pessoa por e-mail (e por WhatsApp, se o canal estiver ligado);
 *  * `acompanhamentoDoCadastro`, que é o que a Central mostra depois do envio.
 *
 * **A regra que manda aqui é a da seção 2: cadastro não é contratação.** Enviar
 * o cadastro muda o status do lead e nada mais. A organização continua em
 * `PROSPECT`, nenhum contrato existe, nenhuma assinatura é criada e nenhum
 * acesso ao sistema de leilões é liberado. Isso tem teste próprio, e é teste
 * de regra de negócio, não de implementação.
 *
 * O status visível ao interessado sai sempre de `rotuloPublico` (D-006): o
 * banco guarda um status só, e Central e Painel leem o mesmo mapa.
 */
import { randomInt } from 'node:crypto';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { registrarEvento, type Origem, type Ator } from '../auditoria.ts';
import { log } from '../log.ts';
import { config } from '../config/ambiente.ts';
import {
  descricaoPublica,
  exigirTransicaoValida,
  rotuloPublico,
  type StatusLead,
} from '../dominio/lead-status.ts';
import { PERGUNTAS, perguntaPor, type Pergunta } from '../dominio/questionario.ts';
import { satisfazExigencia, statusDoDocumento, type StatusDocumento } from '../dominio/documentos.ts';
import { documentosDaOrganizacao, tiposDeDocumento } from '../documentos/upload.ts';
import { enviarEmail, remetente } from '../integracoes/email/index.ts';
import {
  MODELOS_WHATSAPP,
  enviarWhatsApp,
  whatsappAtivo,
} from '../integracoes/whatsapp/index.ts';
import {
  cadastroAberto,
  contatosDoCadastro,
  empresaCompleta,
  type LeadDoCadastro,
} from './dados-empresa.ts';
import {
  obrigatoriasFaltando,
  respostasDoCadastro,
  resumoDaResposta,
  type LinhaResposta,
} from './questionario.ts';
import { ROTA_DOCUMENTOS, ROTA_EMPRESA } from './passos.ts';
import { podeEditarCadastro } from './guardas.ts';
import { descartarRascunho } from './rascunho.ts';

export const ACAO_ENVIO = {
  enviado: 'cadastro.enviado',
  recusado: 'cadastro.envio.recusado',
} as const;

export const ETIQUETA_AVISO = 'cadastro.enviado';

/** Endereços dos passos que resolvem pendência. */
// O endereço do passo de documentos mora em `passos.ts`, que é o mapa dos
// passos do cadastro. Reexportado aqui porque a lista de pendências aponta para
// ele, e duas constantes com o mesmo endereço divergem no primeiro renome.
export { ROTA_DOCUMENTOS } from './passos.ts';
export const ROTA_QUESTIONARIO = '/central/cadastro/questionario';
export const ROTA_ACOMPANHAMENTO = '/central/cadastro';

// ---------------------------------------------------------------------------
// Protocolo
// ---------------------------------------------------------------------------

/**
 * Alfabeto do protocolo, sem `0`, `O`, `1` e `I`.
 *
 * O protocolo é lido em voz alta ao telefone e digitado de novo pela equipe;
 * zero e letra O no mesmo código custam uma ligação a mais.
 */
const ALFABETO = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const TAMANHO_SUFIXO = 6;
export const PREFIXO_PROTOCOLO = 'FX';
export const FORMATO_PROTOCOLO = /^FX-\d{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;

function sufixoAleatorio(): string {
  let saida = '';
  for (let i = 0; i < TAMANHO_SUFIXO; i += 1) saida += ALFABETO[randomInt(ALFABETO.length)];
  return saida;
}

/**
 * Protocolo de acompanhamento, no formato `FX-2026-7F3K9Q`.
 *
 * Sorteado, e não sequencial: sequência contaria em público quantas empresas
 * se cadastraram e precisaria de trava de concorrência para não repetir. O
 * `existe` confere colisão, e o índice único de `leads.protocolo` é a garantia
 * final — 32^6 combinações por ano tornam a repetição um acidente raro, e
 * acidente raro ainda precisa de rede.
 */
export function gerarProtocolo(agora: Date, existe: (candidato: string) => boolean): string {
  const ano = agora.getUTCFullYear();
  for (let tentativa = 0; tentativa < 20; tentativa += 1) {
    const candidato = `${PREFIXO_PROTOCOLO}-${ano}-${sufixoAleatorio()}`;
    if (!existe(candidato)) return candidato;
  }
  throw new Error('Não foi possível gerar um protocolo livre depois de 20 tentativas.');
}

/**
 * O protocolo já está em uso?
 *
 * Consulta direta, fora do repositório, de propósito: o protocolo é chave
 * única global, a pergunta é "existe em qualquer organização" e a resposta é um
 * booleano. Filtrar por organização aqui deixaria passar colisão com outra
 * empresa, que é exatamente o que esta função evita. Nenhum dado de cliente
 * sai daqui.
 */
function protocoloEmUso(db: Banco, candidato: string): boolean {
  return db.one<{ um: number }>('SELECT 1 AS um FROM leads WHERE protocolo = ?', [candidato]) !== null;
}

// ---------------------------------------------------------------------------
// Pendências e revisão
// ---------------------------------------------------------------------------

export type Pendencia = {
  /** Identificador estável, para o teste e para a tela destacar o passo. */
  chave: 'empresa' | 'documentos' | 'questionario';
  /** Texto escrito para quem preenche o cadastro. */
  descricao: string;
  rota: string;
};

/** Exigência documental ainda sem arquivo enviado. */
export type ExigenciaDocumento = {
  chave: string;
  nome: string;
  obrigatoriedade: string;
  status: StatusDocumento;
};

/**
 * Situação de cada tipo do catálogo para esta organização.
 *
 * `lead` recorta por cadastro, e quem conhece o cadastro deve passá-lo: uma
 * empresa pode ter um cadastro fechado e outro em preenchimento, e sem o
 * recorte a exigência obrigatória do cadastro novo apareceria cumprida pelo
 * arquivo aprovado do cadastro anterior — o envio destravaria sem documento
 * (D-261). Com `null`, o leitor responde pela organização inteira, o que é o
 * certo quando não há cadastro em aberto. O argumento não tem default de
 * propósito: esquecê-lo reintroduziria o furo em silêncio e com tipo válido.
 */
export function exigenciasDeDocumento(
  db: Banco,
  ctx: Contexto,
  lead: string | null,
): ExigenciaDocumento[] {
  const dossies = documentosDaOrganizacao(db, ctx, { lead });
  const porTipo = new Map<string, StatusDocumento>();
  for (const item of dossies) {
    const atual = porTipo.get(item.documento.tipo_documento_id);
    // Com vários dossiês do mesmo tipo, vale o melhor estado: a exigência está
    // atendida se algum arquivo daquele tipo foi entregue.
    if (atual === undefined || (!satisfazExigencia(atual) && satisfazExigencia(item.status))) {
      porTipo.set(item.documento.tipo_documento_id, item.status);
    }
  }

  return tiposDeDocumento(db).map((tipo) => ({
    chave: tipo.chave,
    nome: tipo.nome,
    obrigatoriedade: tipo.obrigatoriedade,
    status: porTipo.get(tipo.id) ?? statusDoDocumento(null),
  }));
}

/**
 * O que falta para o cadastro poder ser enviado.
 *
 * Documento obrigatório precisa estar **enviado**, não aprovado: a análise é da
 * equipe e acontece depois do envio. Documento condicional e opcional não
 * trava o envio; a equipe pede o que faltar pela complementação (tarefa 2.15).
 */
export function pendenciasDoEnvio(db: Banco, ctx: Contexto, lead: LeadDoCadastro): Pendencia[] {
  const pendencias: Pendencia[] = [];

  if (!empresaCompleta(lead)) {
    pendencias.push({
      chave: 'empresa',
      descricao: 'Faltam dados obrigatórios da empresa, como endereço e representante legal.',
      rota: ROTA_EMPRESA,
    });
  }

  const faltandoDocumento = exigenciasDeDocumento(db, ctx, lead.id).filter(
    (e) => e.obrigatoriedade === 'OBRIGATORIO' && e.status === 'AUSENTE',
  );
  if (faltandoDocumento.length > 0) {
    const nomes = faltandoDocumento.map((e) => e.nome).join(', ');
    pendencias.push({
      chave: 'documentos',
      descricao: `Falta anexar: ${nomes}.`,
      rota: ROTA_DOCUMENTOS,
    });
  }

  const faltandoPergunta = obrigatoriasFaltando(respostasDoCadastro(db, ctx, lead.id));
  if (faltandoPergunta.length > 0) {
    const quantas = faltandoPergunta.length;
    pendencias.push({
      chave: 'questionario',
      descricao:
        quantas === 1
          ? 'Falta uma pergunta do questionário de dimensionamento.'
          : `Faltam ${quantas} perguntas do questionário de dimensionamento.`,
      rota: ROTA_QUESTIONARIO,
    });
  }

  return pendencias;
}

export type RespostaRevisada = { chave: string; rotulo: string; resumo: string };

export type ResumoCadastro = {
  lead: LeadDoCadastro;
  contatos: ReturnType<typeof contatosDoCadastro>;
  questionario: RespostaRevisada[];
  documentos: ExigenciaDocumento[];
  pendencias: Pendencia[];
  podeEnviar: boolean;
  statusPublico: string;
  descricaoStatus: string;
};

/** Tudo o que a tela de revisão mostra antes do envio (seção 4.6, item 1). */
export function resumoDoCadastro(db: Banco, ctx: Contexto): ResumoCadastro | null {
  const lead = cadastroAberto(db, ctx);
  if (!lead) return null;

  const respostas = respostasDoCadastro(db, ctx, lead.id);
  const pendencias = pendenciasDoEnvio(db, ctx, lead);

  return {
    lead,
    contatos: contatosDoCadastro(db, ctx, lead.id),
    questionario: revisarQuestionario(respostas),
    documentos: exigenciasDeDocumento(db, ctx, lead.id),
    pendencias,
    podeEnviar: lead.status === 'RASCUNHO' && pendencias.length === 0,
    statusPublico: rotuloPublico(lead.status),
    descricaoStatus: descricaoPublica(lead.status),
  };
}

/** Respostas na ordem do catálogo, já em texto, para a revisão. */
export function revisarQuestionario(
  respostas: Record<string, LinhaResposta>,
): RespostaRevisada[] {
  const saida: RespostaRevisada[] = [];
  for (const pergunta of PERGUNTAS) {
    const resposta = respostas[pergunta.chave];
    if (!resposta) continue;
    saida.push({
      chave: pergunta.chave,
      rotulo: pergunta.rotulo,
      resumo: resumoDaResposta(pergunta, resposta),
    });
  }
  // Resposta de pergunta que saiu do catálogo continua existindo no banco, e
  // esconder não ajuda ninguém a entender o que a empresa respondeu.
  for (const chave of Object.keys(respostas)) {
    if (perguntaPor(chave)) continue;
    const resposta = respostas[chave] as LinhaResposta;
    const avulsa: Pergunta = {
      chave,
      rotulo: chave,
      ajuda: '',
      formato: 'TEXTO',
      obrigatoria: false,
    };
    saida.push({ chave, rotulo: chave, resumo: resumoDaResposta(avulsa, resposta) });
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

export type MotivoRecusaEnvioCadastro =
  | 'sem_cadastro'
  | 'cadastro_enviado'
  | 'cadastro_incompleto'
  | 'sem_permissao';

export type ResultadoEnvioCadastro =
  | { ok: true; leadId: string; protocolo: string; status: StatusLead; statusPublico: string }
  | { ok: false; motivo: MotivoRecusaEnvioCadastro; pendencias?: Pendencia[]; protocolo?: string };

export const MENSAGEM_RECUSA_ENVIO: Record<MotivoRecusaEnvioCadastro, string> = {
  sem_cadastro:
    'Não encontramos um cadastro aberto para a sua empresa. Recarregue a página e, se o aviso ' +
    'continuar, fale com a nossa equipe.',
  cadastro_enviado: 'Este cadastro já foi enviado. Acompanhe o andamento pelo protocolo.',
  cadastro_incompleto: 'Ainda falta alguma coisa antes de enviar. Veja a lista abaixo.',
  sem_permissao:
    'O seu perfil pode ver o cadastro, mas não enviá-lo para análise. Quem envia é o administrador ' +
    'da sua empresa.',
};

export type ContextoEnvioCadastro = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type Acompanhamento = {
  protocolo: string | null;
  status: StatusLead;
  statusPublico: string;
  descricaoStatus: string;
  enviadoEm: string | null;
};

/** O que a Central mostra depois do envio (seção 4.6, item 3). */
export function acompanhamentoDoCadastro(lead: LeadDoCadastro): Acompanhamento {
  return {
    protocolo: lead.protocolo,
    status: lead.status,
    statusPublico: rotuloPublico(lead.status),
    descricaoStatus: descricaoPublica(lead.status),
    enviadoEm: lead.enviado_em ?? null,
  };
}

type Representante = { nome: string; email: string; telefone: string | null };

function representanteDoLead(db: Banco, lead: LeadDoCadastro): Representante | null {
  if (!lead.representante_user_id) return null;
  return db.one<Representante>('SELECT nome, email, telefone FROM users WHERE id = ?', [
    lead.representante_user_id,
  ]);
}

function corpoDoAviso(
  nome: string,
  razaoSocial: string,
  protocolo: string,
  statusPublico: string,
): string {
  const endereco = `${config.appUrl}${ROTA_ACOMPANHAMENTO}`;
  return [
    `Olá, ${nome}.`,
    '',
    `Recebemos o cadastro de ${razaoSocial}. O protocolo de acompanhamento é ${protocolo}.`,
    '',
    `Situação agora: ${statusPublico}. A nossa equipe comercial vai analisar os dados e os`,
    'documentos enviados e falar com você. Se faltar alguma informação, avisamos por aqui.',
    '',
    `Para acompanhar o andamento, entre na Central do Cliente: ${endereco}`,
    '',
    'O cadastro é o primeiro passo da análise comercial e não cria contrato nem libera acesso',
    'ao sistema de leilões. A liberação acontece depois da proposta aceita, do contrato',
    'formalizado e da implantação concluída.',
    '',
    'Equipe FlexAuction',
  ].join('\n');
}

/**
 * Avisa o interessado. Nunca derruba o envio.
 *
 * O cadastro já está enviado quando esta função roda: falha de e-mail não pode
 * desfazer o protocolo que a pessoa acabou de ver na tela. A falha vai para o
 * log, e o reenvio é assunto da equipe.
 */
async function avisar(
  representante: Representante,
  lead: LeadDoCadastro,
  protocolo: string,
  statusPublico: string,
): Promise<{ email: boolean; whatsapp: boolean }> {
  const saida = { email: false, whatsapp: false };

  try {
    await enviarEmail({
      para: { email: representante.email, nome: representante.nome },
      assunto: `Cadastro recebido — protocolo ${protocolo}`,
      texto: corpoDoAviso(representante.nome, lead.razao_social, protocolo, statusPublico),
      responderPara: remetente().email,
      etiqueta: ETIQUETA_AVISO,
      // O protocolo é único, então reprocessar a fila não manda dois avisos.
      chaveIdempotencia: `${ETIQUETA_AVISO}:${protocolo}`,
    });
    saida.email = true;
  } catch (erro) {
    log.error('cadastro.aviso.email_falhou', {
      leadId: lead.id,
      protocolo,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
  }

  // Seção 4.6: WhatsApp só "se configurado".
  if (representante.telefone && whatsappAtivo()) {
    try {
      await enviarWhatsApp({
        telefone: representante.telefone,
        modelo: MODELOS_WHATSAPP.cadastroEnviado,
        parametros: [representante.nome, protocolo],
        etiqueta: ETIQUETA_AVISO,
        chaveIdempotencia: `${ETIQUETA_AVISO}:${protocolo}`,
      });
      saida.whatsapp = true;
    } catch (erro) {
      log.error('cadastro.aviso.whatsapp_falhou', {
        leadId: lead.id,
        protocolo,
        erro: erro instanceof Error ? erro.message : String(erro),
      });
    }
  }

  return saida;
}

/**
 * Envia o cadastro para análise.
 *
 * Gera o protocolo, muda o status para `ENVIADO` pela transição validada do
 * domínio, grava a trilha e avisa o interessado. Nada mais: nenhum cliente é
 * ativado e nenhum acesso é liberado por este caminho.
 */
export async function enviarCadastro(
  db: Banco,
  ctx: Contexto,
  contexto: ContextoEnvioCadastro,
): Promise<ResultadoEnvioCadastro> {
  // Enviar o cadastro é o ato que abre o ciclo comercial: pede a mesma
  // permissão de escrita das etapas (D-278).
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);

  const statusPublico = rotuloPublico('ENVIADO');

  /**
   * Veredito da parte transacional. O envio tem efeito externo (e-mail e
   * WhatsApp ao interessado), e efeito externo não mora dentro da transação:
   * ela decide e grava, e só depois os avisos saem.
   */
  type Veredito =
    | { enviado: false; resultado: ResultadoEnvioCadastro }
    | { enviado: true; leadId: string; protocolo: string };

  // Leitura, decisão, gravação e trilha na mesma transação (D-212, D-272). O
  // status e as pendências eram lidos antes do BEGIN e o UPDATE era
  // incondicional: dois envios concorrentes geravam dois protocolos, o segundo
  // sobrescrevia o primeiro, e o interessado ficava com um protocolo de e-mail
  // que já não existia no cadastro. Agora o UPDATE só vale enquanto o status
  // ainda for RASCUNHO, e quem perde a corrida não escreve nada.
  const veredito = db.transacao<Veredito>(() => {
    const lead = cadastroAberto(db, ctx);
    if (!lead) return { enviado: false, resultado: { ok: false, motivo: 'sem_cadastro' } };

    const base = {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: orgId,
      entidade: 'leads',
      entidadeId: lead.id,
    };

    // Enviar duas vezes não gera dois protocolos nem duas análises. O segundo
    // clique recebe o protocolo que já existe.
    const jaEnviado = (status: string, protocolo: string | null): Veredito => {
      registrarEvento(
        db,
        { ...base, acao: ACAO_ENVIO.recusado, detalhe: { motivo: 'já enviado', status } },
        agora,
      );
      return {
        enviado: false,
        resultado: { ok: false, motivo: 'cadastro_enviado', protocolo: protocolo ?? undefined },
      };
    };

    if (lead.status !== 'RASCUNHO') return jaEnviado(lead.status, lead.protocolo ?? null);

    const pendencias = pendenciasDoEnvio(db, ctx, lead);
    if (pendencias.length > 0) {
      registrarEvento(
        db,
        {
          ...base,
          acao: ACAO_ENVIO.recusado,
          detalhe: { motivo: 'cadastro incompleto', pendencias: pendencias.map((p) => p.chave) },
        },
        agora,
      );
      return { enviado: false, resultado: { ok: false, motivo: 'cadastro_incompleto', pendencias } };
    }

    // A transição é do domínio (D-006), e não um UPDATE solto: é o módulo de
    // status que sabe de onde para onde o lead pode ir.
    exigirTransicaoValida(lead.status, 'ENVIADO');

    const gerado = gerarProtocolo(agora, (candidato) => protocoloEmUso(db, candidato));
    const alteradas = db.run(
      `UPDATE leads
          SET status = 'ENVIADO', status_em = ?, enviado_em = ?, protocolo = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ? AND status = 'RASCUNHO'`,
      [iso, iso, gerado, iso, lead.id, repo.organizacaoDe()],
    ).alteradas;
    if (alteradas !== 1) {
      // Rede de segurança, não caminho esperado: com `BEGIN` deferido, a
      // escrita que perde a corrida levanta `database is locked` antes de
      // devolver zero (é o conflito do WAL que sustenta D-212). Se chegar aqui,
      // nada foi escrito — e o protocolo de quem ganhou não pode ser lido deste
      // snapshot, então a tela recebe a recusa sem número e recarrega.
      return jaEnviado('ENVIADO', null);
    }

    registrarEvento(
      db,
      {
        ...base,
        acao: ACAO_ENVIO.enviado,
        campo: 'status',
        valorAnterior: lead.status,
        valorNovo: 'ENVIADO',
        detalhe: { protocolo: gerado, statusPublico },
      },
      agora,
    );
    return { enviado: true, leadId: lead.id, protocolo: gerado };
  });

  if (!veredito.enviado) return veredito.resultado;
  const { leadId, protocolo } = veredito;

  // O rascunho morre com o envio. Ele existe para quem ainda está
  // preenchendo; depois do envio guardaria dado pessoal (endereço, contatos,
  // CPF do representante) sem finalidade nenhuma, e nenhum outro caminho da
  // aplicação o limparia: `salvarRascunho` recusa lead fora de `RASCUNHO`,
  // então a linha ficaria congelada com o conteúdo para sempre (seção 8).
  // Falha aqui não desfaz o envio: o cadastro já está em análise, e o
  // descarte pendente vira linha de log em vez de erro na tela.
  const descarte = descartarRascunho(db, ctx, {}, { ator: contexto.ator, origem: contexto.origem, agora });
  if (!descarte.ok) {
    log.error('cadastro.rascunho.nao_descartado', { leadId, protocolo, motivo: descarte.motivo });
  }

  // A ficha do aviso é a que acabou de ser gravada, relida depois do COMMIT:
  // o e-mail cita a razão social que está no cadastro enviado.
  const enviado = repo.um<LeadDoCadastro>('leads', leadId);
  const representante = enviado ? representanteDoLead(db, enviado) : null;
  if (enviado && representante) {
    await avisar(representante, enviado, protocolo, statusPublico);
  } else {
    log.warn('cadastro.aviso.sem_representante', { leadId, protocolo });
  }

  return { ok: true, leadId, protocolo, status: 'ENVIADO', statusPublico };
}
