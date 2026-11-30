/**
 * As quatro regras de disparo das automações (seção 6.10; tarefa 7.10).
 *
 * Cada regra é uma função que lê o banco e devolve os avisos **devidos hoje**,
 * sem criar nada: quem cria, resolve destinatário e conta é `rodada.ts`. A
 * separação não é estética — é o que permite testar "a condição dispara?" sem
 * passar por notificação, destinatário e idempotência de uma vez, e é o que faz
 * cada regra caber em uma consulta que se lê inteira.
 *
 * Todas as consultas varrem **todas as empresas**: é rotina de sistema, sem
 * sessão, e o recorte não está no `WHERE` da varredura — está em cada aviso, que
 * nasce com o `organization_id` da linha de origem e só alcança quem tem vínculo
 * ativo com ela (ver `destinatarios.ts`). Escrever isso aqui importa porque é a
 * única leitura do projeto sem filtro por empresa, e ela precisa ser óbvia para
 * quem revisa.
 *
 * Nenhuma regra manda nada. Nenhuma escreve. Só leem e descrevem.
 */
import { config } from '../config/ambiente.ts';
import type { Banco } from '../db/driver.ts';
import type { TipoNotificacao } from '../notificacoes/catalogo.ts';
import type { PrioridadeTicket, StatusTicket } from '../suporte/estados.ts';
import {
  COLUNAS_POLITICA_SLA,
  converterPolitica,
  slaDoChamado,
  TabelaDeSla,
  type LinhaPolitica,
} from '../suporte/sla.ts';
import type { ChaveAutomacao } from './catalogo.ts';
import { diaDoInstante, diasEntre, somarMeses } from './datas.ts';

/**
 * Um aviso devido: a condição aconteceu, e falta decidir para quem vai.
 *
 * `organizationId` é nulo só em automação de área `PAINEL`, pela regra da
 * migração 107. `janela` é o marco que entra na chave de idempotência.
 */
export type AvisoDevido = {
  automacao: ChaveAutomacao;
  tipo: TipoNotificacao;
  organizationId: string | null;
  entidade: string;
  entidadeId: string;
  janela: string;
  titulo: string;
  corpo: string;
  caminho: string | null;
  /** Dono natural do aviso interno, quando existe. Ver `destinatarios.ts`. */
  responsavelUserId?: string | null;
};

function dias(n: number): string {
  return `${n} ${n === 1 ? 'dia' : 'dias'}`;
}

/** `2026-12-31` lido como gente lê: `31/12/2026`. */
function dataBr(civil: string): string {
  const [ano, mes, dia] = civil.split('-');
  return `${dia}/${mes}/${ano}`;
}

// ---------------------------------------------------------------------------
// 1. Lembrete de vencimento de contrato
// ---------------------------------------------------------------------------

/**
 * Contrato ativo cujo fim de vigência cai num marco configurado.
 *
 * Só `ATIVO`: contrato expirado ou rescindido não tem vencimento a lembrar, e
 * rascunho não tem vigência. `excluido_em IS NULL` porque rascunho descartado
 * continua no banco para o relatório (migração 014), e lembrar o vencimento de
 * um contrato descartado seria afirmar que ele vale.
 *
 * O marco é o que o contrato alcança **naquele dia**, e não todos de uma vez:
 * um contrato que vence em 60 dias recebe hoje o aviso de 60; quando faltarem
 * 30, recebe o de 30. A chave de idempotência carrega o marco, então os três
 * avisos saem uma vez cada, em dias diferentes.
 *
 * A janela carrega o marco **e o fim da vigência**, e o fim não é decoração: o
 * aceite de uma renovação prorroga `vigencia_fim_em`
 * (`efeitoDoAceiteNoContrato`, em `lib/contratos/vigencia.ts`), e com a janela
 * só de marco a chave `...:antes:30` já existiria — o aviso do novo termo
 * voltaria como repetido e o cliente nunca mais seria lembrado daquele
 * contrato. Com o fim dentro, cada vigência tem a sua janela. É a mesma razão
 * pela qual a validade do documento entra na janela dele (achado da revisão da
 * tarefa 7.10).
 */
export function contratosVencendo(db: Banco, hoje: string): AvisoDevido[] {
  const marcos = config.automacaoContratoDiasAntes;
  if (marcos.length === 0) return [];

  const linhas = db.query<{
    id: string;
    organization_id: string;
    codigo: string;
    titulo: string;
    vigencia_fim_em: string;
  }>(
    `SELECT id, organization_id, codigo, titulo, vigencia_fim_em
       FROM contratos
      WHERE status = 'ATIVO'
        AND excluido_em IS NULL
        AND vigencia_fim_em IS NOT NULL
      ORDER BY vigencia_fim_em, id`,
  );

  const avisos: AvisoDevido[] = [];
  for (const linha of linhas) {
    const fim = String(linha.vigencia_fim_em);
    const restantes = diasEntre(hoje, fim);
    if (restantes < 0) continue;
    const marco = marcos.find((m) => restantes === m);
    if (marco === undefined) continue;

    const codigo = String(linha.codigo);
    avisos.push({
      automacao: 'contrato.vencendo',
      tipo: 'contrato.vencendo',
      organizationId: String(linha.organization_id),
      entidade: 'contrato',
      entidadeId: String(linha.id),
      janela: `antes:${marco}:${fim}`,
      titulo:
        marco === 0
          ? `Contrato ${codigo} vence hoje`
          : `Contrato ${codigo} vence em ${dias(marco)}`,
      corpo:
        `A vigência do contrato ${codigo} — ${String(linha.titulo)} — termina em ` +
        `${dataBr(fim)}${marco === 0 ? ', hoje' : `, daqui a ${dias(marco)}`}. ` +
        'Se a renovação já estiver combinada, fale com a Flex para formalizá-la por aditivo.',
      caminho: `/central/contratos/${String(linha.id)}`,
    });
  }
  return avisos;
}

// ---------------------------------------------------------------------------
// 2. Aceite de contrato ou aditivo parado
// ---------------------------------------------------------------------------

/**
 * Versão de contrato entregue ao cliente, que exige aceite, parada sem aceite
 * há tantos dias quanto um marco configurado.
 *
 * O aviso é **interno** (Painel): quem precisa agir é a Flex, que cobra o
 * cliente pelo canal dela. O cliente já recebeu o pedido de aceite por
 * `contrato.aguardando_aceite` quando o contrato foi apresentado, e repetir o
 * mesmo pedido por automação viraria cobrança automática de assinatura — não é
 * o que a seção 6.10 pede.
 *
 * `enviada_em` é o relógio, e não `criado_em`: versão congelada e não entregue
 * não está parada com o cliente, está parada com a Flex, e esse é outro
 * problema. Versão superada (`atual = 0`) sai da conta porque o aceite dela já
 * não é o que falta.
 */
export function aceitesParados(db: Banco, hoje: string): AvisoDevido[] {
  const marcos = config.automacaoAceiteDiasParado;
  if (marcos.length === 0) return [];

  const linhas = db.query<{
    versao_id: string;
    contrato_id: string;
    organization_id: string;
    codigo: string;
    numero: number;
    tipo: string;
    enviada_em: string;
    razao_social: string;
    responsavel_user_id: string | null;
  }>(
    `SELECT v.id AS versao_id, v.contrato_id, v.organization_id, v.numero, v.tipo,
            v.enviada_em, c.codigo, c.responsavel_user_id, o.razao_social
       FROM contrato_versoes v
       JOIN contratos c ON c.id = v.contrato_id AND c.organization_id = v.organization_id
       JOIN organizations o ON o.id = v.organization_id
      WHERE v.atual = 1
        AND v.exige_aceite = 1
        AND v.enviada_em IS NOT NULL
        AND c.excluido_em IS NULL
        AND c.status IN ('ENVIADO', 'AGUARDANDO_ACEITE', 'ATIVO')
        AND NOT EXISTS (
              SELECT 1 FROM aceites a
               WHERE a.versao_id = v.id
                 AND a.organization_id = v.organization_id
            )
      ORDER BY v.enviada_em, v.id`,
  );

  const avisos: AvisoDevido[] = [];
  for (const linha of linhas) {
    const entregue = diaDoInstante(String(linha.enviada_em));
    if (entregue === null) continue;
    const parado = diasEntre(entregue, hoje);
    if (parado < 0) continue;
    const marco = marcos.find((m) => parado === m);
    if (marco === undefined) continue;

    const codigo = String(linha.codigo);
    const instrumento = linha.tipo === 'ORIGINAL' ? 'instrumento original' : 'aditivo';
    avisos.push({
      automacao: 'contrato.aceite_pendente',
      tipo: 'contrato.aceite_pendente',
      // Aviso de área PAINEL não carrega empresa (migração 107). A empresa
      // aparece no texto, que é da equipe da Flex e enxerga todas.
      organizationId: null,
      entidade: 'contrato_versao',
      entidadeId: String(linha.versao_id),
      janela: `parado:${marco}`,
      titulo: `Aceite parado há ${dias(marco)}: contrato ${codigo}`,
      corpo:
        `A versão ${String(linha.numero)} (${instrumento}) do contrato ${codigo}, de ` +
        `${String(linha.razao_social)}, foi entregue há ${dias(marco)} e segue sem ` +
        'aceite registrado. Vale confirmar com o cliente se o documento chegou a quem assina.',
      caminho: `/admin/contratos/${String(linha.contrato_id)}`,
      responsavelUserId:
        linha.responsavel_user_id === null ? null : String(linha.responsavel_user_id),
    });
  }
  return avisos;
}

// ---------------------------------------------------------------------------
// 3. Documento vencido ou a vencer
// ---------------------------------------------------------------------------

/**
 * Documento aprovado cujo tipo tem prazo de validade (migração 108).
 *
 * A validade é derivada: `decidido_em` da versão aprovada mais
 * `validade_meses` do tipo. Tipo sem prazo não vence — é o padrão, e nenhum
 * tipo nasceu com prazo na migração.
 *
 * Dois avisos, nunca os dois no mesmo dia: `documento.vencido` quando a data
 * passou, `documento.vencendo` num dos marcos antes dela. A janela do vencido
 * carrega a data de validade, e não o dia da rodada: assim "venceu em 10/02"
 * sai **uma vez**, e não todo dia enquanto ninguém reenvia. Reenviado e
 * reaprovado, nasce outra validade e, com ela, outra janela.
 *
 * Quem manda na validade é a **última versão aprovada**, não a versão atual: a
 * empresa que reenvia e tem a nova versão recusada (ou devolvida para
 * reenviar) fica sem documento válido, e era justamente aí que o aviso sumia —
 * a versão atual não era `APROVADO` e o documento saía da consulta. A janela
 * continua sendo a data de validade da versão aprovada, então a recusa não
 * cria aviso novo nem duplica o que já saiu (D-B72). Versão atual ainda
 * pendente de análise segue calada de propósito: a bola está com a Flex, e
 * pedir "envie a versão atualizada" a quem já enviou seria mentir sobre o
 * estado.
 */
export function documentosComValidade(db: Banco, hoje: string): AvisoDevido[] {
  // A lista de marcos governa só o aviso de "a vencer". O de "vencido" não tem
  // marco: a validade passou, e isso continua verdade com a lista vazia —
  // calar-se ali seria esconder cadastro fora de dia por causa de uma
  // configuração de antecedência.
  const marcos = config.automacaoDocumentoDiasAntes;

  const linhas = db.query<{
    documento_id: string;
    organization_id: string;
    decidido_em: string;
    validade_meses: number;
    nome: string;
    titulo: string | null;
  }>(
    `SELECT d.id AS documento_id, d.organization_id, d.titulo,
            va.decidido_em, t.validade_meses, t.nome
       FROM documentos d
       JOIN tipos_documento t ON t.id = d.tipo_documento_id
       JOIN documento_versoes vat
            ON vat.documento_id = d.id
           AND vat.organization_id = d.organization_id
           AND vat.atual = 1
       JOIN documento_versoes va
            ON va.id = (SELECT v2.id
                          FROM documento_versoes v2
                         WHERE v2.documento_id = d.id
                           AND v2.organization_id = d.organization_id
                           AND v2.decisao = 'APROVADO'
                           AND v2.decidido_em IS NOT NULL
                         ORDER BY v2.decidido_em DESC, v2.numero DESC
                         LIMIT 1)
      WHERE d.excluido_em IS NULL
        AND t.validade_meses IS NOT NULL
        AND vat.decisao IN ('APROVADO', 'RECUSADO', 'REENVIAR')
      ORDER BY va.decidido_em, d.id`,
  );

  const avisos: AvisoDevido[] = [];
  for (const linha of linhas) {
    const aprovadoEm = diaDoInstante(String(linha.decidido_em));
    if (aprovadoEm === null) continue;
    const validoAte = somarMeses(aprovadoEm, Number(linha.validade_meses));
    const restantes = diasEntre(hoje, validoAte);
    const nome = String(linha.nome);
    const rotulo = linha.titulo ? `${nome} (${String(linha.titulo)})` : nome;
    const comum = {
      automacao: 'documento.validade' as const,
      organizationId: String(linha.organization_id),
      entidade: 'documento',
      entidadeId: String(linha.documento_id),
      caminho: '/central/documentos',
    };

    if (restantes < 0) {
      avisos.push({
        ...comum,
        tipo: 'documento.vencido',
        janela: `vencido:${validoAte}`,
        titulo: `Documento vencido: ${nome}`,
        corpo:
          `A validade do documento ${rotulo} terminou em ${dataBr(validoAte)}. ` +
          'Envie a versão atualizada pela Central para manter o cadastro em dia.',
      });
      continue;
    }

    const marco = marcos.find((m) => restantes === m);
    if (marco === undefined) continue;
    avisos.push({
      ...comum,
      tipo: 'documento.vencendo',
      janela: `antes:${marco}:${validoAte}`,
      titulo:
        marco === 0
          ? `Documento ${nome} vence hoje`
          : `Documento ${nome} vence em ${dias(marco)}`,
      corpo:
        `A validade do documento ${rotulo} termina em ` +
        `${dataBr(validoAte)}${marco === 0 ? ', hoje' : `, daqui a ${dias(marco)}`}. ` +
        'Envie a versão atualizada pela Central antes disso.',
    });
  }
  return avisos;
}

// ---------------------------------------------------------------------------
// 4. Chamado sem primeira resposta além do prazo
// ---------------------------------------------------------------------------

/**
 * A tabela de SLA, lida sem sessão.
 *
 * `tabelaDeSla` de `lib/suporte/sla.ts` exige contexto com escopo `FLEX` e
 * permissão `suporte.ler`, e está certa: ela serve a tela da fila. A rotina não
 * tem sessão, então faz a consulta aqui, sem o recorte por página, porque a
 * rodada varre todas as empresas de propósito. Inventar um contexto sintético
 * com escopo `FLEX` para reaproveitar a função seria pior: um contexto que
 * passa por `exigirPermissao` é uma chave-mestra em código de produção, e ela
 * não ficaria restrita a este uso.
 *
 * O que muda entre os dois chamadores é só o `WHERE`. As colunas lidas
 * (`COLUNAS_POLITICA_SLA`) e a linha→política (`converterPolitica`) vêm de
 * `lib/suporte/sla.ts`, não de uma cópia local: duas cópias do conversor
 * divergem em silêncio, e o teste que prende as duas pontas está em
 * `tests/automacoes/regras.test.ts` (D-B78).
 *
 * Exportada para o teste alcançar as duas pontas, e não para ter um segundo
 * chamador: é a única leitura pública deste módulo sem guarda e sem filtro por
 * empresa, o oposto do que D-250 e D-252 pedem de uma função exportada. Quem
 * precisar de política de SLA em código de produção com sessão usa
 * `tabelaDeSla`; esta fica para `chamadosSemResposta` e para o teste.
 */
export function politicasDeSla(db: Banco): TabelaDeSla {
  const linhas = db.query<LinhaPolitica>(
    `SELECT ${COLUNAS_POLITICA_SLA}
       FROM sla_politicas`,
  );
  return new TabelaDeSla(linhas.map(converterPolitica));
}

/**
 * Chamado aberto, sem primeira resposta, com o prazo de primeira resposta
 * estourado.
 *
 * O prazo é o do SLA que já vale para o chamado (`lib/suporte/sla.ts`), e não
 * um número desta automação: dois prazos para a mesma coisa fariam a fila
 * mostrar "dentro do prazo" enquanto o aviso dizia "estourou". Chamado sem
 * prioridade classificada não tem prazo definido e não entra — o que falta ali
 * é a classificação, e para isso existe `chamado.novo`.
 *
 * `AGUARDANDO_CLIENTE` sai da conta: a bola está com o cliente. `RESOLVIDO` e
 * `FECHADO` também, pelo filtro de status.
 *
 * A janela é o **prazo**, em instante: um chamado estourado há três dias avisa
 * uma vez, e reclassificar a prioridade gera um aviso novo, porque o prazo
 * passou a ser outro.
 */
export function chamadosSemResposta(db: Banco, agora: Date): AvisoDevido[] {
  const tabela = politicasDeSla(db);

  const linhas = db.query<{
    id: string;
    organization_id: string;
    codigo: string;
    assunto: string;
    status: string;
    prioridade: string | null;
    aberto_em: string;
    fechado_em: string | null;
    responsavel_user_id: string | null;
    razao_social: string;
  }>(
    `SELECT t.id, t.organization_id, t.codigo, t.assunto, t.status, t.prioridade,
            t.aberto_em, t.fechado_em, t.responsavel_user_id, o.razao_social
       FROM tickets t
       JOIN organizations o ON o.id = t.organization_id
      WHERE t.primeira_resposta_em IS NULL
        AND t.status IN ('ABERTO', 'EM_ATENDIMENTO')
      ORDER BY t.aberto_em, t.id`,
  );

  const avisos: AvisoDevido[] = [];
  for (const linha of linhas) {
    const sla = slaDoChamado(
      {
        organizationId: String(linha.organization_id),
        abertoEm: String(linha.aberto_em),
        prioridade:
          linha.prioridade === null ? null : (String(linha.prioridade) as PrioridadeTicket),
        status: String(linha.status) as StatusTicket,
        primeiraRespostaEm: null,
        fechadoEm: linha.fechado_em === null ? null : String(linha.fechado_em),
      },
      tabela,
      agora,
    );
    if (!sla.definido) continue;
    if (sla.primeiraResposta.situacao !== 'ESTOURADO') continue;

    const codigo = String(linha.codigo);
    avisos.push({
      automacao: 'chamado.sem_resposta',
      tipo: 'chamado.sem_resposta',
      organizationId: null,
      entidade: 'ticket',
      entidadeId: String(linha.id),
      janela: `prazo:${sla.primeiraResposta.prazoEm}`,
      titulo: `Chamado ${codigo} sem primeira resposta`,
      corpo:
        `O chamado ${codigo} — ${String(linha.assunto)} — de ${String(linha.razao_social)} ` +
        `passou do prazo de primeira resposta (${sla.primeiraResposta.prazoTexto}): ` +
        `${sla.primeiraResposta.frase}.`,
      caminho: `/admin/suporte/${String(linha.id)}`,
      responsavelUserId:
        linha.responsavel_user_id === null ? null : String(linha.responsavel_user_id),
    });
  }
  return avisos;
}

// ---------------------------------------------------------------------------
// Despachante das regras
// ---------------------------------------------------------------------------

/**
 * A regra de cada automação. O mapa é exaustivo por construção: a chave é
 * `ChaveAutomacao`, e automação nova sem regra aqui não compila.
 *
 * Não há aqui um "avisosDevidos" que junte tudo. Cada regra devolve linhas de
 * **todas** as empresas, e uma função só que entregue o conjunto inteiro é a
 * porta que alguém, um dia, chamaria de uma tela — e aí o contrato de uma
 * empresa apareceria na de outra. Quem percorre o catálogo é a rodada, que
 * transforma cada linha em aviso recortado antes de qualquer coisa ser lida
 * por gente.
 */
export const REGRAS: Record<
  ChaveAutomacao,
  (db: Banco, hoje: string, agora: Date) => AvisoDevido[]
> = {
  'contrato.vencendo': (db, hoje) => contratosVencendo(db, hoje),
  'contrato.aceite_pendente': (db, hoje) => aceitesParados(db, hoje),
  'documento.validade': (db, hoje) => documentosComValidade(db, hoje),
  'chamado.sem_resposta': (db, _hoje, agora) => chamadosSemResposta(db, agora),
};
