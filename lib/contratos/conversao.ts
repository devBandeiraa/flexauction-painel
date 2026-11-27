/**
 * Conversão da proposta aceita em contrato (tarefa 3.14, seção 6.4:
 * "converter proposta aprovada em contrato/assinatura sem redigitação").
 *
 * ---------------------------------------------------------------------------
 * Sem redigitação é uma afirmação sobre o código, não sobre a tela
 * ---------------------------------------------------------------------------
 * A conversão **não** tem campo de entrada de condição nenhuma. Prazo,
 * fidelidade, periodicidade, dia de vencimento, condições de pagamento, índice
 * e periodicidade de reajuste, observação do reajuste, escopo e observações
 * saem todos da versão de proposta aceita, coluna por coluna, por
 * `COLUNAS_HERDADAS`. Quem quiser mudar uma delas muda na proposta (versão
 * nova, que reabre a negociação) ou no contrato (aditivo, tarefa 4.11) — e
 * cada um desses caminhos tem o seu próprio registro. O que esta função faz é
 * copiar, e o teste compara as duas linhas campo a campo.
 *
 * ---------------------------------------------------------------------------
 * Converter não libera nada
 * ---------------------------------------------------------------------------
 * O contrato nasce `RASCUNHO`, pelo gatilho `trg_contratos_nasce_rascunho`, e a
 * versão 1 nasce **aberta** (sem `congelada_em`), pelo
 * `trg_contrato_versoes_nasce_aberta`. Nada em `organizations`, nada em
 * `leads`, nada em acesso ao produto e nada em cobrança — a regra inegociável
 * da seção 2: acesso só depois de aprovação comercial, contrato formalizado e
 * provisionamento. Converter é só o primeiro dos três, e há teste para cada
 * ausência.
 *
 * ---------------------------------------------------------------------------
 * Nenhuma coluna de dinheiro atravessa
 * ---------------------------------------------------------------------------
 * D-224: `contrato_versoes` não tem valor. O preço vive nos itens da versão de
 * proposta, que `proposta_versao_id` aponta e que o gatilho
 * `trg_contrato_versoes_proposta_aceita_insert` garante estar congelada e
 * aceita. Duas cópias do mesmo valor divergiriam no primeiro aditivo; uma
 * referência à versão congelada não divergir nunca é o ponto.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirTodas } from '../auth/rbac.ts';
import { eUsuarioDaFlex } from '../auth/responsavel.ts';
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import {
  propostaDaEquipe,
  versaoAtual,
  type ContextoMontagem,
  type VersaoBruta,
} from '../propostas/montagem.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_CONTRATO = {
  convertido: 'contrato.convertido',
} as const;

/**
 * Converter é ato de contrato, e ler a proposta de onde ele nasce exige as
 * mesmas duas permissões de leitura da montagem (D-209): as condições
 * herdadas são o que a empresa vai pagar, então `preco.ler` não é opcional
 * aqui mais do que lá. `contrato.editar` é a permissão do ato em si.
 */
const PERMISSOES_CONVERTER = [
  'contrato.editar',
  // `contrato.ler` porque a conversão **lê** contrato: ela chama
  // `contratoDaProposta` dentro da transação, e sem a permissão na guarda a
  // recusa sairia como exceção crua no meio da escrita, depois das leituras,
  // quebrando a promessa `{ ok: false, motivo }` do módulo. Nenhum papel
  // semeado hoje tem `contrato.editar` sem `contrato.ler`, e é justamente por
  // isso que a amarra fica no código e não na esperança de o catálogo
  // continuar assim (D-209, achado 3 da revisão da 3.14).
  'contrato.ler',
  'proposta.ler',
  'preco.ler',
] as const;

/** Prefixo do número do contrato. Ver `proximoCodigo`. */
const PREFIXO_CODIGO = 'CTR';

/** Mesmo teto de `criarProposta`: disputa pelo número não é laço infinito. */
const TENTATIVAS_DE_CODIGO = 5;

/**
 * As dez colunas que a versão 1 do contrato **copia** da versão de proposta
 * aceita, com o mesmo nome nas duas tabelas.
 *
 * Esta lista é a definição de "sem redigitação": ela é percorrida na escrita e
 * percorrida de novo no teste de herança. Coluna nova numa das duas tabelas
 * que devesse ser herdada e não entrasse aqui seria um campo que a equipe
 * voltaria a digitar — o teste que compara as duas linhas por esta lista é o
 * que impede isso de passar em silêncio.
 *
 * Fora da lista, de propósito: `valida_ate` (validade é da proposta, não do
 * contrato), `decisao` e `nota_interna` (são a resposta à proposta, e a nota é
 * interna à negociação), `numero` e `atual` (são do contrato novo) e qualquer
 * coluna de documento (o do contrato é gerado no congelamento dele).
 */
export const COLUNAS_HERDADAS = [
  'prazo_meses',
  'fidelidade_meses',
  'pagamento_periodicidade',
  'pagamento_dia_vencimento',
  'pagamento_condicoes',
  'reajuste_indice',
  'reajuste_periodicidade_meses',
  'reajuste_observacao',
  'escopo',
  'observacoes',
] as const satisfies readonly (keyof VersaoBruta)[];

export type MotivoFalhaConversao =
  | 'proposta_inexistente'
  | 'proposta_nao_aceita'
  | 'versao_inexistente'
  | 'versao_nao_aceita'
  | 'contrato_existente'
  | 'responsavel_invalido'
  | 'codigo_indisponivel';

export type ResultadoConversao =
  | { ok: true; contratoId: string; versaoId: string; codigo: string }
  | {
      ok: false;
      motivo: MotivoFalhaConversao;
      campo?: string;
      /** Preenchido só em `contrato_existente`: o contrato que já nasceu dela. */
      contratoId?: string;
    };

export type EntradaConversao = {
  organizacao: string | null;
  propostaId: string;
  /**
   * Quem conduz o contrato. Ausente, herda o responsável da proposta — e, se
   * ela também não tiver, fica o próprio autor da conversão. Único campo de
   * entrada além da proposta, e de propósito: ele não é condição comercial, é
   * quem atende o telefone.
   */
  responsavelUserId?: string | null;
};

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/**
 * Número do contrato: `CTR-AAAA-NNNN`, sequencial por ano.
 *
 * Mesmo desenho e mesmas consequências de `proximoCodigo` em `montagem.ts`: é
 * o número que a equipe cita por telefone, então é único em toda a Flex e não
 * por empresa, e por isso esta é a única consulta do módulo sem filtro de
 * organização. O que ela devolve é um inteiro; nenhum dado de cliente
 * atravessa. Ela não usa o repositório para que a ausência do filtro seja
 * visível na leitura, roda dentro da transação, e o `UNIQUE (codigo)` mais o
 * `trg_contratos_nao_substitui_insert` são o árbitro final — colisão derruba a
 * transação e o laço tenta de novo.
 *
 * Contrato excluído logicamente continua contando: reaproveitar o número de um
 * rascunho descartado faria dois instrumentos diferentes atenderem pelo mesmo
 * nome.
 */
function proximoCodigo(db: Banco, ano: number): string {
  const faixa = `${PREFIXO_CODIGO}-${ano}-`;
  const linha = db.one<{ ultimo: number | null }>(
    `SELECT MAX(CAST(substr(codigo, ?) AS INTEGER)) AS ultimo
       FROM contratos
      WHERE codigo GLOB ?`,
    [faixa.length + 1, `${faixa}[0-9]*`],
  );
  const proximo = (linha?.ultimo ?? 0) + 1;
  return `${faixa}${String(proximo).padStart(4, '0')}`;
}

function eColisaoDeCodigo(erro: unknown): boolean {
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  return mensagem.includes('contratos.codigo') || mensagem.includes('com este codigo');
}

/**
 * O contrato que já nasceu desta proposta, se houver.
 *
 * Exportada porque a tela do Painel precisa da mesma resposta para decidir
 * entre oferecer o botão de converter e levar ao contrato que existe — e duas
 * consultas com a mesma pergunta divergiriam. Contrato excluído logicamente
 * **não** conta: ele é rascunho descartado (D-230 só permite excluir
 * rascunho), e descartar existe justamente para poder converter de novo.
 *
 * **Escopo `FLEX`, e não só `contrato.ler`** (achado 2 da revisão da 3.14).
 * `contrato.ler` é permissão de área `AMBAS`, e quatro papéis de cliente a
 * têm: sem a guarda de escopo, uma sessão da Central recebia aqui o contrato
 * em `RASCUNHO` da própria empresa — um instrumento que nunca foi
 * apresentado, cuja redação ainda vai mudar. Isolamento entre empresas estava
 * íntegro; o que faltava era não mostrar ao cliente o que ainda não existe
 * para ele. A leitura de contrato da Central é a tarefa 4.10, e ela nasce com
 * o recorte dela (D-234).
 */
export function contratoDaProposta(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
  organizacao: string | null,
): { id: string; codigo: string; status: string; total: number } | null {
  exigirEscopo(ctx, 'FLEX');
  // `preco.ler` entra porque o retorno carrega `total`: a guarda da função não
  // pode ser mais fraca que o dado que ela entrega, e hoje quem a protegia era
  // a página que a chama (tarefa 3.15, mesma regra de D-209 e D-242).
  exigirTodas(ctx, ['contrato.ler', 'preco.ler']);
  const orgId = escopoDeDados(ctx, organizacao);
  const repo = repositorio(db, ctx);
  const linhas = repo.lista<{ id: string; codigo: string; status: string }>('contratos', {
    organizacao: orgId,
    colunas: ['id', 'codigo', 'status'],
    onde: 'proposta_id = ?',
    parametros: [propostaId],
    // **Descendente**, e com a contagem ao lado: `015` passou a impedir dois
    // contratos vivos da mesma proposta, mas enquanto a ordem era ascendente
    // com `limite: 1` um gêmeo gravado por fora ficava invisível para a tela
    // em vez de aparecer (achado 4 da revisão). Esconder a divergência é pior
    // do que mostrá-la.
    ordem: { coluna: 'criado_em', direcao: 'desc' },
    limite: 1,
  });
  const primeira = linhas[0];
  if (!primeira) return null;
  return {
    ...primeira,
    total: repo.contar('contratos', {
      organizacao: orgId,
      onde: 'proposta_id = ?',
      parametros: [propostaId],
    }),
  };
}

/**
 * Converte a proposta aceita em contrato `RASCUNHO` com a versão 1 `ORIGINAL`
 * aberta, herdando as condições da versão de proposta aceita.
 *
 * **Exige a proposta aceita, não só a versão.** O gatilho do banco cobra que a
 * versão apontada esteja congelada e com `decisao = 'ACEITA'`; esta função
 * cobra também `propostas.status = 'ACEITA'`, que é a mesma verdade vista do
 * outro lado e o que a tela mostra. Uma proposta cuja versão atual foi aceita
 * mas cujo status não acompanhou é dado corrompido, e converter sobre dado
 * corrompido é como ele se espalha.
 *
 * **Uma proposta, um contrato.** A segunda conversão da mesma proposta é
 * recusada com `contrato_existente` e o id do que já existe, em vez de criar o
 * irmão gêmeo que ninguém saberia qual vale. A conferência é dentro da
 * transação: fora dela, dois cliques simultâneos passariam os dois.
 *
 * **A versão 1 nasce aberta.** Montar não é apresentar: o congelamento, o
 * documento e o envio são o passo seguinte (tarefa 3.14b), e é lá que o
 * instrumento passa a ser o que foi apresentado. Aqui ela existe para poder
 * receber o ajuste de redação que todo contrato recebe antes de ir — sem que
 * nenhuma **condição** tenha sido digitada de novo.
 */
export function converterPropostaEmContrato(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaConversao,
  contexto: ContextoMontagem,
): ResultadoConversao {
  // `exigirEscopo` antes das permissões: formalizar contrato é ato da Flex.
  // Hoje nenhum papel de cliente tem `contrato.editar` (a área dela é
  // `PAINEL`), mas a regra não deve depender de qual permissão um papel futuro
  // receba, e a borda do Painel não é o único caminho até aqui.
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_CONVERTER);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const contratoId = novoId('ctr');
  const versaoId = novoId('cvs');

  for (let tentativa = 1; tentativa <= TENTATIVAS_DE_CODIGO; tentativa += 1) {
    try {
      // Ver `LEITURA_DENTRO_DA_TRANSACAO`, em `montagem.ts`: a leitura decide o
      // conteúdo da escrita (as dez colunas herdadas) e decide se pode
      // escrever (nenhum contrato ainda), então ela mora na mesma transação.
      return db.transacao((): ResultadoConversao => {
        const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
        if (!proposta) return { ok: false, motivo: 'proposta_inexistente' };
        if (proposta.status !== 'ACEITA') return { ok: false, motivo: 'proposta_nao_aceita' };

        const versao = versaoAtual(db, ctx, entrada.propostaId, organizacao);
        if (!versao) return { ok: false, motivo: 'versao_inexistente' };
        // O gatilho recusaria com erro de banco cru; recusar aqui dá motivo
        // legível à tela e mantém a promessa `{ ok: false, motivo }`.
        if (!versao.congelada_em || versao.decisao !== 'ACEITA') {
          return { ok: false, motivo: 'versao_nao_aceita' };
        }

        const existente = contratoDaProposta(db, ctx, entrada.propostaId, organizacao);
        if (existente) {
          return { ok: false, motivo: 'contrato_existente', contratoId: existente.id };
        }

        // O responsável é **usuário da Flex, ativo e não excluído** — a regra
        // que `009_crm.sql` escreveu e que `interacoes.ts` cumpre. Conferir só
        // a existência do id deixava gravar na ficha da Alfa um usuário
        // cliente da Beta como responsável, e qualquer rotina futura que
        // notifique o responsável mandaria dado contratual da Alfa para a
        // outra empresa (achado 1 da revisão da 3.14). Qual **papel** a pessoa
        // tem continua sendo assunto do RBAC; a que empresa ela pertence, não.
        // A conferência recai sobre o que a **entrada** mandou. Herdar o
        // responsável que a proposta já tinha não se recusa por a pessoa ter
        // saído da Flex depois: o vínculo é histórico, `ON DELETE SET NULL`
        // cuida da saída, e recusar ali travaria uma conversão legítima por
        // causa de um dado que ninguém digitou agora.
        const pedido = limpar(entrada.responsavelUserId);
        if (pedido && !eUsuarioDaFlex(db, pedido)) {
          return { ok: false, motivo: 'responsavel_invalido', campo: 'responsavelUserId' };
        }
        const responsavel = pedido ?? proposta.responsavel_user_id ?? contexto.ator.userId ?? null;

        const repo = repositorio(db, ctx);
        const codigo = proximoCodigo(db, agora.getUTCFullYear());

        repo.inserir(
          'contratos',
          {
            id: contratoId,
            proposta_id: proposta.id,
            codigo,
            // O título é o da proposta: ele descreve o mesmo negócio, e
            // redigitá-lo é exatamente o que a seção 6.4 proíbe. Renomear o
            // contrato depois é edição de identidade, não conversão.
            titulo: proposta.titulo,
            status: 'RASCUNHO',
            status_em: iso,
            responsavel_user_id: responsavel,
            criado_por_user_id: contexto.ator.userId ?? null,
            criado_em: iso,
            atualizado_em: iso,
          },
          organizacao,
        );

        // As dez colunas herdadas, pela lista única. Escrever campo a campo
        // aqui abriria a segunda definição que `COLUNAS_HERDADAS` existe para
        // evitar: o teste de herança percorre a mesma lista.
        const herdadas: Record<string, string | number | null> = {};
        for (const coluna of COLUNAS_HERDADAS) {
          herdadas[coluna] = versao[coluna];
        }

        repo.inserir(
          'contrato_versoes',
          {
            id: versaoId,
            contrato_id: contratoId,
            numero: 1,
            atual: 1,
            tipo: 'ORIGINAL',
            proposta_versao_id: versao.id,
            ...herdadas,
            // Todo instrumento original exige aceite: é ele que prova que a
            // empresa concordou, e sem ele o contrato não chega a `ATIVO`
            // (D-226). Dispensa de aceite existe no schema para o aditivo que
            // não muda obrigação, e é decisão da tarefa 4.11.
            exige_aceite: 1,
            criado_em: iso,
            atualizado_em: iso,
          },
          organizacao,
        );

        registrarEvento(
          db,
          {
            ator: contexto.ator,
            origem: contexto.origem,
            organizationId: organizacao,
            acao: ACAO_CONTRATO.convertido,
            entidade: 'contratos',
            entidadeId: contratoId,
            // `numeroContrato` e `numeroProposta`, e não `codigo`: o redator de
            // segredos apaga todo campo cujo nome contenha "codigo" (código de
            // recuperação, de MFA), e com razão — mas estes dois números são
            // justamente o que responde "qual contrato nasceu de qual
            // proposta" numa leitura da trilha. O nome muda; a proteção fica
            // inteira (mesma escolha de `criarProposta`).
            detalhe: {
              numeroContrato: codigo,
              numeroProposta: proposta.codigo,
              propostaId: proposta.id,
              propostaVersaoId: versao.id,
              numeroPropostaVersao: versao.numero,
              versaoId,
              numeroVersao: 1,
              tipo: 'ORIGINAL',
              // Que nada foi digitado: a lista do que veio copiado. É o que uma
              // auditoria da seção 8 precisa para refazer o caminho de volta
              // até a versão congelada.
              herdado: [...COLUNAS_HERDADAS],
            },
          },
          agora,
        );

        // E os **valores** herdados, com par anterior/novo, que é o que a
        // seção 8 cobra de toda alteração relevante. O evento acima diz *o que
        // aconteceu* e de onde veio; estas linhas dizem *o que passou a
        // valer* — dez condições comerciais entrando no banco sem nenhum valor
        // na trilha era o único ponto cego do fluxo (achado 7 da revisão).
        // `antes` é nulo em todas: a versão acabou de nascer.
        registrarAlteracao(
          db,
          {
            ator: contexto.ator,
            origem: contexto.origem,
            organizationId: organizacao,
            acao: ACAO_CONTRATO.convertido,
            entidade: 'contrato_versoes',
            entidadeId: versaoId,
            antes: Object.fromEntries(COLUNAS_HERDADAS.map((coluna) => [coluna, null])),
            depois: herdadas,
            campos: [...COLUNAS_HERDADAS],
          },
          agora,
        );

        return { ok: true, contratoId, versaoId, codigo };
      });
    } catch (erro) {
      // Só a disputa pelo número é motivo para insistir. Qualquer outra falha
      // de banco é defeito, e engolir isso aqui o esconderia atrás de cinco
      // tentativas e de uma mensagem errada (mesma lição de `criarProposta`).
      if (!eColisaoDeCodigo(erro)) throw erro;
    }
  }
  return { ok: false, motivo: 'codigo_indisponivel', campo: 'codigo' };
}
