/**
 * Ciclo da proposta (tarefa 3.12, seção 6.4: "registrar envio, aceite, recusa
 * ou expiração" e "manter histórico de versões e condições anteriores").
 *
 * `montagem.ts` monta a versão aberta; este módulo é o que acontece **depois**
 * de ela estar montada: congelar e enviar, registrar a resposta da empresa, e
 * abrir a versão seguinte quando a negociação continua.
 *
 * ---------------------------------------------------------------------------
 * O estado da proposta é consequência da decisão da versão
 * ---------------------------------------------------------------------------
 * `propostas.status` nunca é escrito sozinho: a migração 013 tem o gatilho
 * `trg_propostas_status_exige_versao`, que recusa `ENVIADA` sem versão atual
 * enviada e recusa `ACEITA`/`RECUSADA`/`EXPIRADA` sem versão atual com aquela
 * decisão (decisão 4 de 013). Então a ordem de escrita é sempre a mesma:
 * **primeiro a versão, depois a proposta**. Invertida, o gatilho derruba a
 * transação — e é de propósito que ele derrube, porque a alternativa é um
 * estado que nenhuma versão justifica.
 *
 * ---------------------------------------------------------------------------
 * Aceitar proposta não contrata, não libera e não cobra
 * ---------------------------------------------------------------------------
 * `ACEITA` é o registro de que a empresa respondeu sim. Contrato, assinatura e
 * acesso ao sistema de leilões são as tarefas 3.13, 3.14 e a fase 6, e cada
 * uma exige o seu próprio passo: contrato formalizado e provisionamento
 * (seção 2). Este módulo não escreve em `organizations.status`, não cria
 * contrato e não cria cobrança — e há teste para cada uma das três ausências.
 *
 * ---------------------------------------------------------------------------
 * O que é imutável, e quem garante
 * ---------------------------------------------------------------------------
 * Congelar é o ato que torna a versão o registro do que foi apresentado: daí em
 * diante `trg_proposta_versoes_congelada_imutavel` recusa reescrever condição,
 * documento, número, autoria e decisão, e os itens dela ficam travados pelos
 * três gatilhos de `proposta_itens`. Revisar não reabre a versão congelada —
 * cria a seguinte, copiando condições e itens.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirTodas } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import { dataDoDia } from '../dominio/formato.ts';
import {
  eDecisaoVersaoProposta,
  LIMITE_MOTIVO_DECISAO,
  type DecisaoVersaoProposta,
} from '../dominio/proposta.ts';
import {
  itensDaVersao,
  montagemDaProposta,
  propostaDaEquipe,
  totaisDeItens,
  versaoAtual,
  type ContextoMontagem,
  type ItemBruto,
  type ResultadoProposta,
  type VersaoBruta,
} from './montagem.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_CICLO = {
  enviada: 'proposta.enviada',
  aceita: 'proposta.aceita',
  recusada: 'proposta.recusada',
  expirada: 'proposta.expirada',
  versaoAberta: 'proposta.versao.aberta',
} as const;

/**
 * As mesmas duas permissões da montagem (D-209): decidir o ciclo de uma
 * proposta é mexer no valor que a empresa vai pagar, então `preco.ler` não é
 * opcional aqui mais do que lá.
 */
const PERMISSOES_EDITAR = ['proposta.editar', 'preco.ler'] as const;

/** Teto de versões por proposta. Acima disto é laço, não negociação. */
export const VERSOES_MAXIMAS_POR_PROPOSTA = 50;

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/** Mesma guarda de `montagem.ts`: escrita que não achou a linha perdeu a corrida. */
function exigirUmaLinha(alteradas: number, tabela: string, id: string): void {
  if (alteradas !== 1) {
    throw new Error(
      `Escrita em ${tabela} não alcançou a linha ${id}: ela foi alterada ou apagada ` +
        'entre a leitura e a escrita. Releia e refaça.',
    );
  }
}

/**
 * O instante **do ato inteiro**, garantidamente posterior ao da transição
 * anterior.
 *
 * `trg_propostas_status_exige_versao` recusa `NEW.status_em <= OLD.status_em`,
 * e com razão: duas transições com a mesma marca de tempo tornam indecidível
 * qual veio antes. Mas isso derrubaria com erro de banco cru a sequência
 * legítima que acontece no mesmo milissegundo — enviar e registrar o aceite de
 * uma proposta já respondida por telefone, por exemplo, ou dois passos de um
 * teste com relógio fixo. Em vez de recusar quem clicou rápido, o módulo
 * avança um milissegundo.
 *
 * **E o instante avançado vale para o ato todo**: `congelada_em`, `enviada_em`,
 * `decidida_em`, `atualizado_em`, `status_em` e a hora da trilha saem todos
 * deste relógio. Enquanto só `status_em` era empurrado, a coluna que o gatilho
 * vigia passava a discordar de `decidida_em` e de `audit_log.ocorrido_em` do
 * mesmo ato — um contador sintético em vez de "quando o estado passou a valer"
 * (achado 1 da revisão da 3.12).
 *
 * O caso degenerado é `status_em` já estar no futuro, por relógio corrigido ou
 * linha importada: aí o ato recebe `anterior + 1 ms`, que também está no
 * futuro. É deliberado, e é o menor dos males — a alternativa é recusar uma
 * operação legítima por causa de um dado que a pessoa não escreveu, e a ordem
 * entre as transições continua verdadeira.
 */
function instanteDoAto(anterior: string, agora: Date): Date {
  const iso = agora.toISOString();
  if (iso > anterior) return agora;
  const base = Date.parse(anterior);
  // `anterior` que não é data é dado corrompido: levantar aqui é melhor que
  // gravar uma transição cuja ordem ninguém consegue reconstruir — e melhor
  // que devolver `agora`, que o gatilho recusaria com erro de constraint cru.
  if (!Number.isFinite(base)) {
    throw new Error(`Instante da transição anterior não é data: ${String(anterior)}`);
  }
  return new Date(base + 1);
}

/**
 * A versão atual, com a proposta já confirmada, ou o motivo de não haver uma.
 *
 * Diferente de `versaoAbertaPara`, da montagem: aqui a versão congelada é
 * justamente o caso de interesse, então quem recusa é cada operação, pela
 * regra dela.
 */
function versaoCorrente(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
  orgId: string,
): VersaoBruta | { motivo: 'versao_inexistente' } {
  const versao = versaoAtual(db, ctx, propostaId, orgId);
  return versao ?? { motivo: 'versao_inexistente' };
}

// ---------------------------------------------------------------------------
// Envio: congelar a versão e registrar que ela foi apresentada
// ---------------------------------------------------------------------------

export type EntradaEnvio = {
  organizacao: string | null;
  propostaId: string;
};

/**
 * Congela a versão aberta, marca o envio e leva a proposta a `ENVIADA`.
 *
 * **Recusa versão com pendência de montagem.** Proposta sem item, sem escopo,
 * sem prazo, sem dia de vencimento, com total negativo, com validade já
 * vencida ou com fidelidade maior que o prazo não é proposta apresentável — e
 * uma vez congelada ela não se corrige mais, só se substitui por outra versão.
 * A conferência é na saída e não na entrada justamente para que montar continue
 * incremental (ver `pendenciasDe`).
 *
 * **Não manda e-mail.** O envio registrado aqui é o ato comercial: a versão
 * passa a ser o que foi apresentado, com autor e data. Quem entrega o
 * documento à empresa é o adaptador de e-mail transacional, que é fornecedor
 * em aberto (pendência humana).
 *
 * **E ainda não guarda o documento, que é dívida aberta e tem prazo.** A
 * decisão 6 da migração 013 diz que o lugar do arquivo apresentado são as
 * colunas `documento_*` desta versão, e que gerá-lo é trabalho das tarefas
 * 3.11 e 3.12. As colunas só aceitam escrita **neste** UPDATE: depois dele
 * `trg_proposta_versoes_congelada_imutavel` recusa, então toda versão
 * congelada antes de a geração existir fica sem a evidência do que a empresa
 * recebeu — e isso não se corrige depois. É a tarefa **3.12b**, aberta na fase
 * 3 por causa dessa irreversibilidade (D-219); enquanto ela não entrar, o
 * banco reproduz as condições e não o documento.
 */
export function enviarProposta(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEnvio,
  contexto: ContextoMontagem,
): ResultadoProposta {
  // `exigirEscopo` antes das permissões: movimentar o ciclo é ato da Flex. Hoje
  // nenhum papel de cliente tem `proposta.editar`, então o RBAC já barraria —
  // mas a regra não deve depender de qual permissão um papel futuro receba, e
  // a borda do Painel não é o único caminho até aqui (achado 5 da revisão).
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const relogio = contexto.agora ?? new Date();

  // Leitura e escrita na mesma transação: ver `LEITURA_DENTRO_DA_TRANSACAO`,
  // em `montagem.ts`. Aqui a leitura decide se pode congelar, e congelar é
  // irreversível — a releitura fora da transação deixaria passar a versão que
  // ganhou um item entre a conferência e o congelamento.
  return db.transacao((): ResultadoProposta => {
    const montagem = montagemDaProposta(db, ctx, entrada.propostaId, organizacao, relogio);
    if (!montagem) return { ok: false, motivo: 'proposta_inexistente' };
    const { proposta, versao } = montagem;
    if (!versao) return { ok: false, motivo: 'versao_inexistente' };
    if (versao.congelada_em) return { ok: false, motivo: 'versao_congelada' };
    if (montagem.pendencias.length > 0) {
      return { ok: false, motivo: 'montagem_pendente' };
    }

    const agora = instanteDoAto(proposta.status_em, relogio);
    const iso = agora.toISOString();
    const repo = repositorio(db, ctx);

    // A trilha da versão é gravada **antes** das escritas, e é o único lugar do
    // módulo em que a ordem se inverte: `proposta_versoes.auditoria_id` existe
    // para a versão apontar o evento que a congelou, e a coluna só aceita
    // escrita neste UPDATE — depois dele o gatilho de imutabilidade recusa
    // qualquer mudança nela. Mesmo desenho de `gestao-cliente.ts`.
    const auditoriaId = registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CICLO.enviada,
        entidade: 'proposta_versoes',
        entidadeId: versao.id,
        // `numeroProposta` e não `codigo`: o redator de segredos apaga todo
        // campo cujo nome contenha "codigo", e aqui o número é justamente o que
        // responde "qual proposta era esta" (mesma escolha de `criarProposta`).
        detalhe: {
          numeroProposta: proposta.codigo,
          numeroVersao: versao.numero,
          propostaId: proposta.id,
          unicaCentavos: montagem.totais.unicaCentavos,
          mensalCentavos: montagem.totais.mensalCentavos,
          itens: montagem.totais.itens,
          validaAte: versao.valida_ate,
        },
      },
      agora,
    );

    exigirUmaLinha(
      repo.atualizar(
        'proposta_versoes',
        versao.id,
        {
          congelada_em: iso,
          enviada_em: iso,
          enviada_por_user_id: contexto.ator.userId ?? null,
          // O nome fica **copiado** na versão, e não só o id: é a evidência de
          // quem apresentou, e ela precisa continuar legível depois de a pessoa
          // sair da Flex — `ON DELETE SET NULL` apaga o vínculo, não o fato.
          enviada_por_nome: contexto.ator.nome ?? null,
          auditoria_id: auditoriaId,
          atualizado_em: iso,
        },
        organizacao,
      ),
      'proposta_versoes',
      versao.id,
    );

    exigirUmaLinha(
      repo.atualizar(
        'propostas',
        proposta.id,
        { status: 'ENVIADA', status_em: iso, atualizado_em: iso },
        organizacao,
      ),
      'propostas',
      proposta.id,
    );

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CICLO.enviada,
        entidade: 'propostas',
        entidadeId: proposta.id,
        antes: { status: proposta.status },
        depois: { status: 'ENVIADA' },
        campos: ['status'],
      },
      agora,
    );
    // E o par de valores das colunas da versão que mudaram: o evento acima diz
    // *o que aconteceu*, com os totais; estas linhas dizem *o que era e o que
    // passou a ser*, que é o que a seção 8 cobra de toda alteração relevante
    // (achado 4 da revisão).
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CICLO.enviada,
        entidade: 'proposta_versoes',
        entidadeId: versao.id,
        antes: { congelada_em: versao.congelada_em, enviada_em: versao.enviada_em },
        depois: { congelada_em: iso, enviada_em: iso },
        campos: ['congelada_em', 'enviada_em'],
      },
      agora,
    );

    return { ok: true, alterou: true, propostaId: proposta.id, versaoId: versao.id };
  });
}

// ---------------------------------------------------------------------------
// Decisão: aceite, recusa e expiração
// ---------------------------------------------------------------------------

export type EntradaDecisao = {
  organizacao: string | null;
  propostaId: string;
  decisao: DecisaoVersaoProposta | string;
  /** Obrigatório na recusa; observação opcional no aceite e na expiração. */
  motivo?: string | null;
};

/**
 * Registra a resposta da empresa à versão enviada: aceite, recusa ou expiração.
 *
 * As três moram na mesma função porque são o mesmo ato de escrita — fechar a
 * versão enviada com um desfecho — e porque o gatilho da migração as trata
 * igual. O que muda entre elas é a validação, e são três regras:
 *
 *  - **recusa exige motivo**, que o `CHECK` de 013 também exige: "perdemos"
 *    sem por quê não alimenta nem a conciliação nem o relatório de perdas;
 *  - **expiração exige validade vencida**, porque expirar é a validade ter
 *    passado sem resposta. Marcar como expirada uma proposta que ainda vale é
 *    desistir por ela — para isso existe a recusa, com motivo;
 *  - **versão sem envio não recebe decisão**, e versão já decidida não muda de
 *    desfecho: o `CHECK` e o gatilho de imutabilidade dizem o mesmo, e aqui a
 *    recusa chega com motivo legível em vez de erro de constraint.
 *
 * Aceite **não** contrata e **não** libera acesso: ver o cabeçalho do módulo.
 */
export function registrarDecisaoDaProposta(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaDecisao,
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const relogio = contexto.agora ?? new Date();

  const decisao = limpar(String(entrada.decisao ?? '')) ?? '';
  if (!eDecisaoVersaoProposta(decisao)) {
    return { ok: false, motivo: 'decisao_invalida', campo: 'decisao' };
  }
  const motivo = limpar(entrada.motivo);
  if (decisao === 'RECUSADA' && !motivo) {
    return { ok: false, motivo: 'decisao_motivo_obrigatorio', campo: 'motivo' };
  }
  if (motivo && motivo.length > LIMITE_MOTIVO_DECISAO) {
    return { ok: false, motivo: 'texto_longo', campo: 'motivo' };
  }

  return db.transacao((): ResultadoProposta => {
    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente' };
    const alvo = versaoCorrente(db, ctx, proposta.id, organizacao);
    if ('motivo' in alvo) return { ok: false, motivo: alvo.motivo };
    if (!alvo.enviada_em) return { ok: false, motivo: 'versao_nao_enviada' };
    if (alvo.decisao) return { ok: false, motivo: 'decisao_ja_registrada' };

    // Expirar é a validade ter passado, e a comparação é de dia: `valida_ate`
    // não tem hora, e `dataDoDia` é o dia em Brasília — às 23h o UTC já virou
    // amanhã, e uma proposta que vale até hoje apareceria vencida.
    if (decisao === 'EXPIRADA' && (!alvo.valida_ate || alvo.valida_ate >= dataDoDia(relogio))) {
      return { ok: false, motivo: 'validade_nao_vencida', campo: 'decisao' };
    }

    // Um instante para o ato todo: decisão, `atualizado_em`, `status_em` e a
    // hora da trilha. Ver `instanteDoAto`.
    const agora = instanteDoAto(proposta.status_em, relogio);
    const iso = agora.toISOString();
    const repo = repositorio(db, ctx);
    exigirUmaLinha(
      repo.atualizar(
        'proposta_versoes',
        alvo.id,
        {
          decisao,
          decidida_em: iso,
          decidida_por_user_id: contexto.ator.userId ?? null,
          decidida_por_nome: contexto.ator.nome ?? null,
          decisao_motivo: motivo,
          atualizado_em: iso,
        },
        organizacao,
      ),
      'proposta_versoes',
      alvo.id,
    );

    exigirUmaLinha(
      repo.atualizar(
        'propostas',
        proposta.id,
        { status: decisao, status_em: iso, atualizado_em: iso },
        organizacao,
      ),
      'propostas',
      proposta.id,
    );

    const acao =
      decisao === 'ACEITA'
        ? ACAO_CICLO.aceita
        : decisao === 'RECUSADA'
          ? ACAO_CICLO.recusada
          : ACAO_CICLO.expirada;

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao,
        entidade: 'propostas',
        entidadeId: proposta.id,
        antes: { status: proposta.status },
        depois: { status: decisao },
        campos: ['status'],
      },
      agora,
    );
    // O par de valores das colunas da versão (achado 4 da revisão). O motivo
    // entra aqui, e não só no detalhe do evento: o detalhe é truncado no mesmo
    // limite do campo, então um motivo no limite chegaria cortado à trilha.
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao,
        entidade: 'proposta_versoes',
        entidadeId: alvo.id,
        antes: { decisao: alvo.decisao, decidida_em: null, decisao_motivo: null },
        depois: { decisao, decidida_em: iso, decisao_motivo: motivo },
        campos: ['decisao', 'decidida_em', 'decisao_motivo'],
      },
      agora,
    );
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao,
        entidade: 'proposta_versoes',
        entidadeId: alvo.id,
        detalhe: {
          numeroProposta: proposta.codigo,
          numeroVersao: alvo.numero,
          propostaId: proposta.id,
          decisao,
          motivo,
          validaAte: alvo.valida_ate,
          enviadaEm: alvo.enviada_em,
        },
      },
      agora,
    );

    return { ok: true, alterou: true, propostaId: proposta.id, versaoId: alvo.id };
  });
}

// ---------------------------------------------------------------------------
// Revisão: a versão seguinte, com o que a anterior dizia
// ---------------------------------------------------------------------------

export type EntradaRevisao = {
  organizacao: string | null;
  propostaId: string;
};

/**
 * Abre a versão seguinte, copiando as condições e os itens da atual, e devolve
 * a proposta a `RASCUNHO`.
 *
 * É assim que a seção 6.4 pede o histórico: a versão congelada fica inteira,
 * com o que foi apresentado, por quem e com que resposta, e a negociação
 * continua na cópia. Copiar, e não reabrir, é o que torna "condições
 * anteriores" uma coisa que existe.
 *
 * **Proposta aceita não se revisa.** Mudar o que a empresa já aceitou é
 * aditivo de contrato, não versão de proposta: ele mora em `contrato_versoes`
 * (tarefa 3.13) e exige aceite novo. Deixar revisar aqui faria a proposta
 * aceita voltar a rascunho e o "sim" da empresa passar a valer para condições
 * que ela nunca viu.
 *
 * Versão **ainda aberta** também não se revisa: ela já é a versão de trabalho,
 * e duplicá-la só criaria um número a mais sem nada entre os dois.
 */
export function abrirVersaoNova(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaRevisao,
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const relogio = contexto.agora ?? new Date();

  return db.transacao((): ResultadoProposta => {
    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente' };
    const alvo = versaoCorrente(db, ctx, proposta.id, organizacao);
    if ('motivo' in alvo) return { ok: false, motivo: alvo.motivo };
    // A guarda lê a **decisão da versão**, que é a fonte, e não só
    // `propostas.status`, que é o espelho dela: o gatilho de 013 só confere a
    // correspondência entre os dois quando o status muda, então um status
    // defasado destravaria a revisão de uma versão aceita (achado 8 da
    // revisão). As duas conferências ficam, porque custam uma comparação.
    if (alvo.decisao === 'ACEITA' || proposta.status === 'ACEITA') {
      return { ok: false, motivo: 'proposta_aceita' };
    }
    if (!alvo.congelada_em) return { ok: false, motivo: 'versao_aberta_existente' };
    const agora = instanteDoAto(proposta.status_em, relogio);
    const iso = agora.toISOString();

    const maior = db.one<{ ultimo: number | null }>(
      `SELECT MAX(numero) AS ultimo FROM proposta_versoes
        WHERE proposta_id = ? AND organization_id = ?`,
      [proposta.id, organizacao],
    );
    const numero = (maior?.ultimo ?? alvo.numero) + 1;
    if (numero > VERSOES_MAXIMAS_POR_PROPOSTA) {
      return { ok: false, motivo: 'versoes_demais' };
    }

    const repo = repositorio(db, ctx);
    // A anterior deixa de ser a atual **antes** da inserção: o índice único
    // parcial de `atual = 1` e o gatilho `nao_substitui` recusam duas versões
    // atuais na mesma proposta, e a ordem invertida derruba a transação.
    // `atual` não está na lista do gatilho de imutabilidade, então a versão
    // congelada aceita esta e só esta mudança.
    exigirUmaLinha(
      repo.atualizar('proposta_versoes', alvo.id, { atual: 0, atualizado_em: iso }, organizacao),
      'proposta_versoes',
      alvo.id,
    );

    const versaoId = novoId('pvs');
    repo.inserir(
      'proposta_versoes',
      {
        id: versaoId,
        proposta_id: proposta.id,
        numero,
        atual: 1,
        // As condições vêm copiadas: revisar é mudar o que precisa mudar, e
        // obrigar a redigitar prazo, reajuste e escopo é o convite ao erro que
        // a seção 6.4 fecha ao pedir conversão "sem redigitação".
        prazo_meses: alvo.prazo_meses,
        fidelidade_meses: alvo.fidelidade_meses,
        pagamento_periodicidade: alvo.pagamento_periodicidade,
        pagamento_dia_vencimento: alvo.pagamento_dia_vencimento,
        pagamento_condicoes: alvo.pagamento_condicoes,
        reajuste_indice: alvo.reajuste_indice,
        reajuste_periodicidade_meses: alvo.reajuste_periodicidade_meses,
        reajuste_observacao: alvo.reajuste_observacao,
        escopo: alvo.escopo,
        observacoes: alvo.observacoes,
        // Validade **não** é copiada: a da anterior é a data que venceu ou que
        // está vencendo, e herdá-la faria a versão nova nascer com pendência de
        // validade vencida — ou, pior, nascer válida até ontem e parecer viva.
        // Nota interna também não: ela é o rascunho daquela rodada.
        criado_em: iso,
        atualizado_em: iso,
      },
      organizacao,
    );

    const itens = db.query<ItemBruto>(
      `SELECT id, versao_id, categoria, recorrencia, descricao, detalhe,
              quantidade, valor_unitario_centavos, ordem, criado_em
         FROM proposta_itens
        WHERE versao_id = ? AND proposta_id = ? AND organization_id = ?
        ORDER BY ordem, id`,
      [alvo.id, proposta.id, organizacao],
    );
    for (const item of itens) {
      repo.inserir(
        'proposta_itens',
        {
          id: novoId('pit'),
          proposta_id: proposta.id,
          versao_id: versaoId,
          categoria: item.categoria,
          recorrencia: item.recorrencia,
          descricao: item.descricao,
          detalhe: item.detalhe,
          quantidade: item.quantidade,
          valor_unitario_centavos: item.valor_unitario_centavos,
          ordem: item.ordem,
          criado_em: iso,
          atualizado_em: iso,
        },
        organizacao,
      );
    }

    exigirUmaLinha(
      repo.atualizar(
        'propostas',
        proposta.id,
        { status: 'RASCUNHO', status_em: iso, atualizado_em: iso },
        organizacao,
      ),
      'propostas',
      proposta.id,
    );

    // Os totais da versão nova saem de `itensDaVersao`, que confere categoria e
    // recorrência contra o catálogo e levanta no que não entende. Remapear
    // `ItemBruto` com `as never` passava por cima dessa conferência, e uma
    // recorrência fora do catálogo não daria erro: ela simplesmente
    // desapareceria da soma, e a trilha registraria o total errado da versão
    // copiada (achado 9 da revisão).
    const totais = totaisDeItens(itensDaVersao(db, ctx, versaoId, organizacao));

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CICLO.versaoAberta,
        entidade: 'propostas',
        entidadeId: proposta.id,
        antes: { status: proposta.status },
        depois: { status: 'RASCUNHO' },
        campos: ['status'],
      },
      agora,
    );
    // A versão anterior deixou de ser a atual: é alteração de valor, com par,
    // e não só um detalhe de evento (achado 4 da revisão).
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CICLO.versaoAberta,
        entidade: 'proposta_versoes',
        entidadeId: alvo.id,
        antes: { atual: 1 },
        depois: { atual: 0 },
        campos: ['atual'],
      },
      agora,
    );
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CICLO.versaoAberta,
        entidade: 'proposta_versoes',
        entidadeId: versaoId,
        detalhe: {
          numeroProposta: proposta.codigo,
          numeroVersao: numero,
          propostaId: proposta.id,
          copiadaDe: alvo.id,
          numeroAnterior: alvo.numero,
          decisaoAnterior: alvo.decisao,
          itensCopiados: itens.length,
          unicaCentavos: totais.unicaCentavos,
          mensalCentavos: totais.mensalCentavos,
        },
      },
      agora,
    );

    return { ok: true, alterou: true, propostaId: proposta.id, versaoId };
  });
}
