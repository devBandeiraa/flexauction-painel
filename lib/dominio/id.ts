/**
 * Identificadores opacos. Id sequencial em URL convida a troca de id — o
 * ataque que a seção 8 manda testar. Todo id é aleatório e carrega um prefixo
 * curto que diz de que entidade ele é, o que ajuda a ler log e auditoria.
 */
import { randomUUID } from 'node:crypto';

export type PrefixoId =
  | 'org'
  | 'usr'
  | 'mem'
  | 'ses'
  | 'prt'
  | 'mfa'
  | 'rec'
  | 'tnt'
  | 'aud'
  | 'lim'
  | 'led'
  | 'doc'
  | 'eml'
  // Cadastro público (006_cadastro.sql).
  | 'ctt'
  | 'qst'
  | 'rsc'
  | 'pnd'
  | 'cns'
  // Documentos (008_documentos.sql): versão de documento e registro de acesso.
  // O dossiê usa `doc`, que já existia.
  | 'dvs'
  | 'dac'
  // Tipo do catálogo de documentos exigidos (008_documentos.sql, tarefa 3.7).
  | 'tpd'
  // Envio pela porta de WhatsApp (seção 4.6).
  | 'wpp'
  // CRM comercial (009_crm.sql): atribuição de responsável, origem/campanha e
  // interação (contato, reunião, nota, tarefa).
  | 'lat'
  | 'lor'
  | 'lin'
  // Cliente (011_clientes.sql): contato da ficha do cliente e transição de
  // estado. A organização continua usando `org`, que já existia.
  | 'oct'
  | 'ost'
  // Propostas (013_propostas.sql, tarefa 3.11): a proposta, a versão (rodada
  // de negociação) e o item de preço.
  | 'prp'
  | 'pvs'
  | 'pit'
  // Contratos (014_contratos.sql, tarefa 3.14): o contrato, a versão
  // (original, aditivo ou renovação) e o aceite registrado sobre uma versão.
  | 'ctr'
  | 'cvs'
  | 'ace'
  // Pedido de alteração de dado sensível (017_solicitacoes_cadastrais.sql,
  // tarefa 4.4).
  | 'slc'
  // Convite de colaborador da empresa (019_convites.sql, tarefa 4.8).
  | 'cvt'
  // Envelope da porta de assinatura eletrônica (seções 5.4 e 9, tarefa 4.12).
  // Não há tabela: o envelope vive no provedor, e o id passa a ser o dele
  // quando houver fornecedor contratado.
  | 'asn'
  // Ficha de acesso ao sistema de leilões (100_acesso_produto.sql, tarefa 4.13).
  | 'pac'
  // Financeiro (021_financeiro.sql, tarefas 5.1 a 5.7): assinatura, fatura,
  // item de fatura, pagamento, cartão tokenizado e tentativa de cobrança.
  | 'sub'
  | 'inv'
  | 'iit'
  | 'pay'
  | 'pmt'
  | 'cbt'
  // Evento de webhook do gateway (022_webhook_pagamento.sql, tarefa 5.6).
  | 'gwe'
  // Aviso de cobrança enviado (023_alertas_cobranca.sql, tarefa 5.8).
  | 'cba'
  // Documento da porta de emissão fiscal (seções 6.5 e 9, tarefa 5.13). Não há
  // tabela: a nota vive no emissor, e o id passa a ser o dele quando houver
  // fornecedor contratado.
  | 'nf'
  // Política de suspensão por inadimplência (101_politica_inadimplencia.sql,
  // tarefa 5.14). A linha padrão da Flex tem id fixo, posto pela migração.
  | 'pin'
  // Dados de cobrança e contato financeiro da empresa (102_dados_cobranca.sql,
  // tarefa 5.9). A migração derivou o id das linhas que já existiam do id da
  // organização; este prefixo é para a empresa admitida depois dela.
  | 'dco'
  // Suporte (104_suporte.sql, tarefas 6.11, 6.13 e 6.14): chamado, mensagem,
  // anexo, política de SLA, comunicado e verbete da base de conhecimento. As
  // políticas padrão da Flex têm id fixo, posto pela migração.
  | 'tkt'
  | 'tms'
  | 'tax'
  | 'sla'
  | 'cmn'
  | 'bcn'
  // Implantação e checklist de entrada em produção (106_implantacao.sql,
  // tarefa 6.15): o projeto de entrada em produção e cada item do checklist.
  | 'imp'
  | 'imi'
  // Amostra de telemetria de consumo (026_telemetria.sql, tarefa 6.5).
  | 'tlm'
  // Solicitação de mudança de infraestrutura e a janela de manutenção que a
  // execução dela exige (024_infraestrutura.sql, tarefa 6.8).
  | 'chg'
  | 'mnt'
  // Incidente de infraestrutura (024_infraestrutura.sql, tarefa 6.10): a falha
  // não planejada, com causa raiz, impacto e resolução.
  | 'inc'
  // Ordem enviada à porta de provedor cloud (029_provisionamento.sql, tarefa 6.9).
  | 'prv'
  // Versões, notas de versão e implantações de versão (105_releases.sql,
  // tarefa 6.16): a versão do produto, cada nota dela e o registro de que um
  // ambiente de um cliente recebeu aquela versão.
  | 'rls'
  | 'rln'
  | 'dpl'
  // Notificação e a tentativa de envio dela pelos canais externos
  // (107_notificacoes.sql, tarefa 7.7).
  | 'ntf'
  | 'nev'
  // Rodada de automação de eficiência (108_automacoes.sql, tarefa 7.10).
  | 'aut';

export function novoId(prefixo: PrefixoId): string {
  return `${prefixo}_${randomUUID().replaceAll('-', '')}`;
}
