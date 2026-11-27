/**
 * Consulta da situação cadastral do CNPJ, do lado do cadastro (seção 4.3,
 * "validar dígitos e, se possível, situação cadastral via serviço confiável";
 * tarefa 3.18).
 *
 * A porta neutra existe desde a fase 2 em `lib/integracoes/cadastro-empresa/`,
 * e **ninguém a chamava**: `leads.situacao_cadastral` ficava em
 * `NAO_CONSULTADA` para sempre, e contratar o fornecedor não faria nada
 * acontecer. Este módulo é o ponto de chamada que faltava (dívida registrada em
 * D-091).
 *
 * ---------------------------------------------------------------------------
 * Por que não espera, e por que não é barreira
 * ---------------------------------------------------------------------------
 * A consulta fala com provedor de terceiro. Ela é disparada sem `await` em
 * `fluxo-conta.ts`, no mesmo desenho do envio do e-mail de confirmação: quem
 * acabou de criar a conta não tem o que fazer com essa espera, e a próxima
 * tela não depende do resultado.
 *
 * E ela nunca impede nada. Serviço fora, sem fornecedor ou CNPJ não encontrado
 * gravam o que de fato se sabe (`INDISPONIVEL`, `NAO_CONSULTADA`,
 * `NAO_ENCONTRADA`) e a análise humana decide — seção 4.6: quem aprova é a
 * equipe. Travar o interessado por indisponibilidade de terceiro seria perder
 * o lead por motivo que não é dele.
 *
 * Com o adaptador `dev`, que é o único que existe hoje, a situação continua
 * `NAO_CONSULTADA` e nada visível muda. O que muda é o caminho existir: trocar
 * `CADASTRO_EMPRESA_ADAPTADOR` passa a produzir efeito.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { contextoDoSistema } from '../tenant/contexto.ts';
import { ATOR_SISTEMA, registrarAlteracao, type Origem } from '../auditoria.ts';
import { log } from '../log.ts';
import {
  consultarSituacaoCadastral,
  eSituacaoCadastral,
  type ConsultaCnpj,
} from '../integracoes/cadastro-empresa/index.ts';

export const ACAO_SITUACAO = 'cadastro.situacao_cadastral.consultada';

export type EntradaSituacao = {
  leadId: string;
  organizationId: string;
  origem: Origem;
  agora?: Date;
};

export type ResultadoSituacao = {
  /** `false` quando a consulta não trouxe nada novo para gravar. */
  gravou: boolean;
  /** `null` quando o lead não foi encontrado e nem houve consulta. */
  consulta: ConsultaCnpj | null;
};

type LinhaSituacao = {
  cnpj: string;
  situacao_cadastral: string;
  situacao_consultada_em: string | null;
};

/**
 * Consulta e grava a situação cadastral do CNPJ do lead.
 *
 * Nunca lança: o retorno diz o que aconteceu e o log guarda o resto. A trilha
 * registra o ator `SISTEMA`, porque ninguém pediu esta consulta — ela é
 * consequência automática de o cadastro ter nascido, e atribuí-la à pessoa que
 * criou a conta diria que ela consultou a Receita.
 *
 * **Só para rotina interna.** Esta função não tem guarda de permissão, porque
 * não há usuário pedindo nada: `contextoDoSistema` existe exatamente para isso.
 * Por isso `leadId` e `organizationId` precisam vir de valor resolvido no
 * servidor — como `criarContaRepresentante` os devolve. Chamador que os
 * repassasse direto da requisição transformaria isto em travessia de tenant sem
 * autorização; o filtro do repositório ainda casaria os dois, mas a conferência
 * de quem pode pedir não existiria.
 */
export async function atualizarSituacaoCadastral(
  db: Banco,
  entrada: EntradaSituacao,
): Promise<ResultadoSituacao> {
  const agora = entrada.agora ?? new Date();
  const ctx = contextoDoSistema();
  const repo = repositorio(db, ctx);

  // O CNPJ sai do próprio lead e não do chamador: é o valor normalizado que
  // passou pela validação de dígitos, e consultar um número diferente do que
  // está gravado produziria uma situação que não descreve este cadastro.
  const atual = repo.um<LinhaSituacao>('leads', entrada.leadId, {
    colunas: ['cnpj', 'situacao_cadastral', 'situacao_consultada_em'],
    organizacao: entrada.organizationId,
  });
  if (!atual) {
    log.error('cadastro.situacao_cadastral.lead_inexistente', { leadId: entrada.leadId });
    return { gravou: false, consulta: null };
  }

  const consulta = await consultarSituacaoCadastral(atual.cnpj);

  // Situação fora do catálogo só pode vir de adaptador novo com defeito. Ela
  // não entra no banco (o CHECK de `006` recusaria e a exceção subiria até o
  // cadastro), e o caso fica no log para quem escreveu o adaptador.
  if (!eSituacaoCadastral(consulta.situacao)) {
    log.error('cadastro.situacao_cadastral.valor_desconhecido', {
      adaptador: consulta.adaptador,
      situacao: String(consulta.situacao),
    });
    return { gravou: false, consulta };
  }

  // Consulta que não consultou nada não apaga o que já se sabia: o adaptador
  // `dev` devolve `NAO_CONSULTADA`, e sobrescrever um `ATIVA` anterior com ele
  // seria desaprender.
  if (!consulta.consultaReal && atual.situacao_cadastral !== 'NAO_CONSULTADA') {
    return { gravou: false, consulta };
  }

  const iso = agora.toISOString();
  // `consultadoEm` só é gravado quando houve consulta de verdade: data de
  // consulta num `NAO_CONSULTADA` afirmaria que alguém olhou e não achou nada.
  const consultadoEm = consulta.consultaReal ? consulta.consultadoEm : null;

  // A comparação é do estado-alvo **inteiro**, e não só da situação. Com isso
  // duas coisas ficam certas de uma vez: reconsulta que confirma a mesma
  // situação atualiza a data (a ficha mostra "Ativa · em <data>", e congelar a
  // data faria a equipe ler uma verificação antiga como se fosse a última); e
  // lead novo com o adaptador `dev` não leva UPDATE inócuo, que mexia em
  // `atualizado_em` sem gravar nada e devolvia `gravou: true` ao chamador.
  if (
    atual.situacao_cadastral === consulta.situacao &&
    atual.situacao_consultada_em === consultadoEm
  ) {
    return { gravou: false, consulta };
  }

  // Escrita e trilha são atômicas (seção 8): a situação anterior só sobrevive
  // no evento, e falha entre as duas deixaria a mudança sem autor, data e par
  // de valores. A consulta externa já aconteceu, bem antes daqui.
  //
  // O UPDATE é condicionado ao estado lido antes da consulta de rede (D-212,
  // D-272), e a janela aqui é a maior do sistema: entre a leitura e a escrita
  // há um `await` de rede. Sem a condição, duas consultas simultâneas — ou uma
  // reconsulta manual durante a automática — gravavam a resposta mais velha
  // por cima da mais nova, desaprendendo um `ATIVA` recente, e a trilha saía
  // com um `antes` que já não era o valor substituído.
  const gravou = db.transacao(() => {
    const alteradas = db.run(
      `UPDATE leads
          SET situacao_cadastral = ?, situacao_consultada_em = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ?
          AND situacao_cadastral IS ? AND situacao_consultada_em IS ?`,
      [
        consulta.situacao,
        consultadoEm,
        iso,
        entrada.leadId,
        entrada.organizationId,
        atual.situacao_cadastral,
        atual.situacao_consultada_em,
      ],
    ).alteradas;
    // Perdeu a corrida: nada escrito, nada auditado. Quem ganhou gravou uma
    // consulta tão recente quanto esta, e a próxima rodada reconsulta.
    if (alteradas !== 1) {
      log.warn('cadastro.situacao_cadastral.corrida_perdida', {
        leadId: entrada.leadId,
        situacao: consulta.situacao,
      });
      return false;
    }

    registrarAlteracao(
      db,
      {
        ator: ATOR_SISTEMA,
        origem: entrada.origem,
        organizationId: entrada.organizationId,
        acao: ACAO_SITUACAO,
        entidade: 'leads',
        entidadeId: entrada.leadId,
        antes: {
          situacao_cadastral: atual.situacao_cadastral,
          situacao_consultada_em: atual.situacao_consultada_em,
        },
        depois: {
          situacao_cadastral: consulta.situacao,
          situacao_consultada_em: consultadoEm,
        },
        detalhe: {
          adaptador: consulta.adaptador,
          consultaReal: consulta.consultaReal,
          observacao: consulta.observacao ?? null,
        },
      },
      agora,
    );
    return true;
  });

  return { gravou, consulta };
}
